// The task's two rows around a page that is drawn alone in a test: its facts, its tools, the decision's
// place and the ⋯ menu's rows stand where the App shows them (src/ui/shell/bar-slots.tsx).

import type { ReactNode } from "react"
import type { Rtl } from "./dom.ts"

/** The fact of the first row by its key (its place in bar-facts.ts); null where it is not said. */
export const factButton = (key: string) =>
  document.querySelector<HTMLElement>(`.tb-facts > button[data-fact="${key}"]`)

/** How the open code is shown: one choice of its View menu. */
export async function pickCodeView(rtl: Rtl, name: string | RegExp) {
  rtl.fireEvent.click(rtl.screen.getByTestId("code-view"))
  const menu = await rtl.screen.findByRole("menu")
  const item = [...menu.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((each) =>
    typeof name === "string" ? each.textContent === name : name.test(each.textContent ?? ""),
  )
  if (item === undefined) throw new Error(`The View menu has no ${name}: ${menu.textContent}`)
  rtl.fireEvent.click(item)
  return item
}

/** Opens "Copy as" in the ⋯ menu and gives what can be copied, one row each. */
export async function copyRows(rtl: Rtl): Promise<HTMLElement[]> {
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "More" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: "Copy as" }))
  const first = await rtl.screen.findByTestId("copy-markdown")
  const menu = first.closest('[role="menu"]')
  return [...(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
}

/** Loaded after the DOM stands, as the page under test is. */
export async function loadTaskBars() {
  const { TaskBarProvider, useMenuRows, useTaskBar } = await import(
    "../../src/ui/shell/bar-slots.tsx"
  )
  const { BarFacts } = await import("../../src/ui/shell/BarFacts.tsx")
  const { StepTrack } = await import("../../src/ui/shell/StepTrack.tsx")
  const { useTaskCode } = await import("../../src/ui/review-workspace/useTaskCode.ts")
  const { closeCode, openReviewWorkspace, useCodeOpen } = await import(
    "../../src/ui/review-workspace/open.ts"
  )
  const { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } = await import(
    "../../src/ui/components/ui/dropdown-menu.tsx"
  )
  function PageMenu() {
    const page = useMenuRows("menu")
    const moment = useMenuRows("moment")
    return (
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger render={<button type="button" aria-label="More" />} />
        <DropdownMenuContent>
          {page}
          {moment}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  function Rows({ taskId }: { taskId: string }) {
    const { decision, editing } = useTaskBar()
    const files = useTaskCode(taskId)?.files ?? 0
    const open = useCodeOpen(taskId)
    const hint = editing.use()
    const file = useTaskBar().reading.use()
    return (
      <div data-testid="bars">
        {file === null ? null : (
          <button
            type="button"
            aria-label={`Back to ${file.back.label}`}
            onClick={file.back.onClick}
          >
            {file.name}
          </button>
        )}
        {hint === null ? <BarFacts /> : <p>{hint}</p>}
        <span ref={decision.set} />
        <PageMenu />
        <StepTrack
          tabs={[]}
          step={null}
          onOpen={closeCode}
          code={{ files, open, onOpen: () => openReviewWorkspace(taskId) }}
        />
      </div>
    )
  }
  /** With the task's id its Code tab stands in the second row, once the page has read the change. */
  return function TaskBars({ taskId = "", children }: { taskId?: string; children: ReactNode }) {
    return (
      <TaskBarProvider>
        <Rows taskId={taskId} />
        {children}
      </TaskBarProvider>
    )
  }
}
