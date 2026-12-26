import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ChevronRightIcon,
  GitMergeIcon,
  GitPullRequestIcon,
  ScanEyeIcon,
} from "lucide-react"
import { toast } from "sonner"
import type { Api, TaskSummary } from "./api.ts"
import { doneWords } from "./home-rows.ts"
import type { Route } from "./hooks.ts"
import { Fold } from "./kit/Fold.tsx"
import { WhoMark } from "./kit/WhoMark.tsx"
import { PREF, usePref } from "./prefs.ts"
import { historyAt as closedAt } from "./shell/lines.ts"
import { useProjectLooks } from "./sidebar/look-context.tsx"
import { projectLabel } from "./sidebar/project-model.ts"

/** How a task closed, in a few words. */
const howClosed = (task: TaskSummary) =>
  task.archived
    ? "archived"
    : (task.closing?.how ?? (task.stage === "abandoned" ? "closed without shipping" : "shipped"))

/** A finished task's line as words: its pull request and what it does, or how it closed. */
const closedWords = (task: TaskSummary) => {
  const { chip, state } = doneWords(task, howClosed(task))
  return [chip, state].filter(Boolean).join(" · ")
}

function dayWord(at: number, now: number): string {
  const day = (ms: number) => new Date(ms).setHours(0, 0, 0, 0)
  const diff = Math.round((day(now) - day(at)) / 86_400_000)
  if (diff <= 0) return "today"
  if (diff === 1) return "yesterday"
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

function ShipLine({
  task,
  now,
  go,
  action,
}: {
  task: TaskSummary
  now: number
  go: (route: Route) => void
  action: { label: string; run: () => void }
}) {
  return (
    <li className="q-ship" data-testid="ship-line">
      <WhoMark who="done" />
      <button
        type="button"
        className="t"
        onClick={() => go({ view: "task", id: task.id, doc: null })}
      >
        {task.title}
      </button>
      <span className="how">
        {closedWords(task)} · {dayWord(closedAt(task), now)}
      </span>
      <button type="button" className="q-btn sm" onClick={action.run}>
        {task.archived ? (
          <ArchiveRestoreIcon size={15} aria-hidden="true" />
        ) : (
          <ArchiveIcon size={15} aria-hidden="true" />
        )}
        {action.label}
      </button>
    </li>
  )
}

export function Shipped({
  api,
  shipped,
  archived,
  now,
  go,
  reload,
}: {
  api: Api
  shipped: TaskSummary[]
  archived: TaskSummary[]
  now: number
  go: (route: Route) => void
  reload: () => void
}) {
  const put = async (task: TaskSummary, away: boolean) => {
    try {
      await api.archive(task.id, away)
      toast.success(away ? "Archived. It waits under Archived." : "Restored")
      reload()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return (
    <>
      <div className="q-list" data-testid="shipped">
        <ul className="m-0 grid list-none p-0">
          {shipped.map((task) => (
            <ShipLine
              key={task.id}
              task={task}
              now={now}
              go={go}
              action={{ label: "Archive", run: () => void put(task, true) }}
            />
          ))}
        </ul>
        {shipped.length === 0 ? (
          <p className="m-0 px-4 py-3.5 text-[13px] text-muted-foreground">Nothing finished yet.</p>
        ) : null}
      </div>
      {archived.length > 0 ? (
        <Fold
          name="Archived"
          count={archived.length}
          line={archived.map((t) => t.title).join(" · ")}
        >
          <ul className="m-0 grid list-none p-0" data-testid="archived">
            {archived.map((task) => (
              <ShipLine
                key={task.id}
                task={task}
                now={now}
                go={go}
                action={{ label: "Restore", run: () => void put(task, false) }}
              />
            ))}
          </ul>
        </Fold>
      ) : null}
    </>
  )
}

/** Home's last three finished tasks, shipped or reviewed; the header folds the list, remembered in this browser. */
export function ShippedLately({
  shipped,
  now,
  go,
  onAll,
}: {
  shipped: TaskSummary[]
  now: number
  go: (route: Route) => void
  onAll: () => void
}) {
  const [open, setOpen] = usePref(PREF.homeShipped, "open", ["open", "folded"] as const)
  const looks = useProjectLooks()
  if (shipped.length === 0) return null
  const expanded = open === "open"
  return (
    <section
      className="hf-section hq-shipped"
      data-testid="shipped-lately"
      data-folded={expanded ? undefined : "true"}
      aria-labelledby="hq-shipped-h"
    >
      <header className="hf-section-header">
        <h2 id="hq-shipped-h">
          <button
            type="button"
            className="hq-fold"
            aria-expanded={expanded}
            aria-controls="hq-shipped-list"
            onClick={() => setOpen(expanded ? "folded" : "open")}
          >
            <ChevronRightIcon size={14} className="hq-chev" aria-hidden="true" />
            <WhoMark who="done" />
            Recently finished
          </button>
        </h2>
        <button type="button" className="q-link hq-all" onClick={onAll}>
          All finished
        </button>
      </header>
      {expanded ? (
        <ul className="hq-list" id="hq-shipped-list">
          {shipped.map((task) => {
            const { chip, state } = doneWords(task, howClosed(task))
            const Icon = task.factory?.kind === "review" ? ScanEyeIcon : GitMergeIcon
            const project = projectLabel({ id: task.project, name: task.projectName }, looks)
            return (
              <li key={task.id} data-testid="shipped-row" data-task-id={task.id}>
                <button
                  type="button"
                  className="hq-row"
                  onClick={() => go({ view: "task", id: task.id, doc: null })}
                >
                  <Icon size={14} className="hq-ic" aria-hidden="true" />
                  <span className="hq-t">{task.title}</span>
                  {chip !== null ? (
                    <span className="hf-chip" data-tone="done" data-testid="shipped-pr">
                      <GitPullRequestIcon size={12} aria-hidden="true" />
                      {chip}
                    </span>
                  ) : null}
                  <span className="hq-meta">
                    {[project, state, dayWord(closedAt(task), now)].filter(Boolean).join(" · ")}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}
