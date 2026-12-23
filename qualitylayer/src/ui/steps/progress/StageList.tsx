// The list of what agents do in a stage, the same for every kind: a mark, the name, where it stands.
// Every row is closed until the person opens it, a failed one too: its closed line says that it
// failed. An opened row stays open while its result changes. Look: `implement-new-light.webp`.

import {
  CheckIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  CircleDashedIcon,
  ClipboardCheckIcon,
  FileDiffIcon,
  ListTreeIcon,
  type LucideIcon,
  MinusIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react"
import { useId, useState } from "react"
import { AgentMark } from "../../kit/marks/AgentMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { openReviewWorkspace } from "../../review-workspace/open.ts"
import { useTaskCode } from "../../review-workspace/useTaskCode.ts"
import { sectionId } from "../../step-page/sections.ts"
import { ItemDetail } from "./ItemDetail.tsx"
import {
  doneWords,
  endWords,
  type StageItem,
  type StageItemState,
  type StageItems,
} from "./items.ts"

/** A list shows this many rows before "Show all". */
const ROWS_SHOWN = 12

const BADGE: Partial<Record<StageItemState, LucideIcon>> = {
  done: CheckIcon,
  fixing: WrenchIcon,
  failed: XIcon,
  "not-needed": MinusIcon,
  "not-run": CircleDashedIcon,
}

const SPOKEN: Record<StageItemState, string> = {
  waiting: "to come",
  working: "in work",
  done: "done",
  fixing: "being fixed",
  failed: "failed",
  "not-needed": "not needed",
  "not-run": "not run",
}

function Badge({ state, n }: { state: StageItemState; n: number }) {
  const Icon = BADGE[state]
  return (
    <span className="sl-no">
      {Icon ? <Icon className="size-3.5" strokeWidth={2.5} aria-hidden="true" /> : n}
    </span>
  )
}

/** The way into the Code side at this step of the build. */
function CodeButton({ taskId, code }: { taskId: string; code: NonNullable<StageItem["code"]> }) {
  // The change itself knows a step's files before anything of it is committed.
  const step = useTaskCode(taskId)?.change?.slices.find((each) => each.n === code.slice)
  const { slice } = code
  const files = step?.files.length ?? code.files
  return (
    <button
      type="button"
      className="sl-code"
      data-testid={`step-code-${slice}`}
      onClick={() => openReviewWorkspace(taskId, { slice })}
    >
      <FileDiffIcon className="size-3.5" aria-hidden="true" />
      {files === 0 ? "View changes" : files === 1 ? "1 file" : `${files} files`}
    </button>
  )
}

function ItemRow({
  item,
  n,
  now,
  taskId,
}: {
  item: StageItem
  n: number
  now: number
  taskId: string | undefined
}) {
  const [open, setOpen] = useState(false)
  const body = useId()
  const { detail, state, agent, code } = item
  const shown = open && detail !== undefined
  const words = endWords(item, now)
  const head = (
    <>
      <Badge state={state} n={n} />
      <span className="sl-title">
        {agent ? <AgentMark agent={agent} size={14} /> : null}
        <span>
          <InlineMarkdown text={item.title} />
        </span>
        <span className="sr-only">, {SPOKEN[state]}</span>
      </span>
      {words !== "" ? <span className="sl-end">{words}</span> : null}
    </>
  )
  return (
    <li className="sl-item" data-testid="stage-item" data-state={state} data-open={shown}>
      <div className="sl-row">
        {detail === undefined ? (
          <div className="sl-head">{head}</div>
        ) : (
          <button
            type="button"
            className="sl-head"
            aria-expanded={shown}
            aria-controls={body}
            onClick={() => setOpen(!open)}
          >
            {head}
          </button>
        )}
        {code && taskId !== undefined ? <CodeButton taskId={taskId} code={code} /> : null}
        <span className="sl-chev" aria-hidden="true">
          {detail === undefined ? null : <ChevronRightIcon className="size-4" />}
        </span>
      </div>
      {shown ? (
        <div className="sl-body" id={body}>
          <ItemDetail detail={detail} />
        </div>
      ) : null}
    </li>
  )
}

export function StageList({
  title,
  items,
  now,
  taskId,
}: StageItems & {
  now: number
  /** With the task, a finished step of the build opens its code. */
  taskId?: string | undefined
}) {
  const [all, setAll] = useState(false)
  if (items.length === 0) return null
  // One hidden row would cost more than it saves: the list shows it.
  const folded = !all && items.length > ROWS_SHOWN + 1
  const Icon = title === "Steps" ? ListTreeIcon : ClipboardCheckIcon
  return (
    <section className="bd-part" aria-label={title} data-testid="step-part">
      <h2 id={`${sectionId(title)}-h`} tabIndex={-1} className="sl-h">
        <Icon className="size-4" aria-hidden="true" />
        <span>{title}</span>
        <span className="bd-n">{doneWords(items)}</span>
      </h2>
      <ol className="sl" data-testid="stage-list">
        {(folded ? items.slice(0, ROWS_SHOWN) : items).map((item, index) => (
          <ItemRow key={item.key} item={item} n={index + 1} now={now} taskId={taskId} />
        ))}
      </ol>
      {folded ? (
        <button
          type="button"
          className="q-btn quiet xs sl-all"
          data-testid="show-all"
          onClick={() => setAll(true)}
        >
          <ChevronsUpDownIcon className="size-3" aria-hidden="true" />
          Show all {items.length}
        </button>
      ) : null}
    </section>
  )
}
