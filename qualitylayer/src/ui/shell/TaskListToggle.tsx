// "Show the task list": the button that brings the hidden sidebar back. While the list is hidden it
// carries Home's Needs-you count, so a task that waits on the person is not out of sight with it.
// Each page keeps its own look and size: the ghost icon button of the App's top bar and the task
// head, an artifact page's `dg-t` tool, or a plain button with the page's own class. The narrow
// window's text "Menu" button shows the count after its word.

import { cn } from "cn"
import { PanelLeftIcon, PanelLeftOpenIcon } from "lucide-react"
import type { Ref } from "react"
import { Button } from "@/components/ui/button"
import { appShortcut, CHORD } from "../kit/command-keys.ts"
import { Hint } from "../sidebar/Hint.tsx"
import { useNeedsYouCount } from "./needs-you-count.tsx"

const BADGE_CAP = 9

/** The count as the badge shows it: "9+" above nine. */
export const badgeText = (count: number) => (count > BADGE_CAP ? `${BADGE_CAP}+` : String(count))

export function TaskListToggle({
  look,
  onOpen,
  compact = false,
  className,
  iconSize,
  ref,
  task,
}: {
  /** `ghost` is the ghost icon button, `artifact` the artifact toolbar's `dg-t` tool, `plain` a bare
   * button that takes the page's own `className`, `bar` a task's own first row. */
  look: "ghost" | "artifact" | "plain" | "bar"
  onOpen: () => void
  /** A narrow window: the text "Menu" button. */
  compact?: boolean
  className?: string
  iconSize?: number
  ref?: Ref<HTMLButtonElement>
  /** The task on the page: its own request stands beside its name, so only the others count. */
  task?: string
}) {
  const count = useNeedsYouCount(task)
  const waiting = count > 0
  if (compact) {
    return (
      <button
        type="button"
        ref={ref}
        className={cn("q-btn quiet sm", className)}
        onClick={onOpen}
        aria-label={waiting ? `Menu, ${count} need you` : "Menu"}
        title={appShortcut("Tasks, search and settings", CHORD.taskList)}
      >
        Menu{waiting ? ` · ${count}` : ""}
      </button>
    )
  }
  const label = waiting ? `Show the task list, ${count} need you` : "Show the task list"
  const tip = appShortcut(
    waiting ? `Show the task list · ${count} need you` : "Show the task list",
    CHORD.taskList,
  )
  const icon = (
    <span className="relative inline-flex">
      <PanelLeftIcon size={iconSize} aria-hidden="true" />
      {waiting ? (
        <span
          data-testid="task-list-count"
          aria-hidden="true"
          className="absolute -top-1.5 -right-2 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-(--ql-amber-ink) px-[3px] text-[10px] leading-none font-semibold text-(--ql-text-on-accent) tabular-nums"
        >
          {badgeText(count)}
        </span>
      ) : null}
    </span>
  )
  if (look === "bar") {
    return (
      <button
        type="button"
        ref={ref}
        className={waiting ? "tb-ic tb-list" : "tb-ic"}
        aria-label={label}
        title={tip}
        onClick={onOpen}
      >
        <PanelLeftOpenIcon size={16} aria-hidden="true" />
        {waiting ? (
          <b data-testid="task-list-count" aria-hidden="true">
            {badgeText(count)}
          </b>
        ) : null}
      </button>
    )
  }
  if (look === "artifact") {
    return (
      <Hint label={tip}>
        <button
          type="button"
          ref={ref}
          className={cn("dg-t", className)}
          aria-label={label}
          onClick={onOpen}
        >
          {icon}
        </button>
      </Hint>
    )
  }
  if (look === "plain") {
    return (
      <button
        type="button"
        ref={ref}
        className={className}
        aria-label={label}
        title={tip}
        onClick={onOpen}
      >
        {icon}
      </button>
    )
  }
  return (
    <Button
      variant="ghost"
      size="icon"
      ref={ref}
      className={className}
      onClick={onOpen}
      aria-label={label}
      title={tip}
    >
      {icon}
    </Button>
  )
}
