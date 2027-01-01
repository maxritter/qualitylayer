// The list of what agents do in a stage, the same for every kind: a mark, the name, where it stands.
// Every row is closed until the person opens it, a failed one too: its closed line says that it
// failed. Only what waits on the person stands open from the start. An opened row stays open while its result changes. Look: `implement-new-light.webp`.

import {
  CheckIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  CircleDashedIcon,
  CircleIcon,
  ClipboardCheckIcon,
  ListTreeIcon,
  type LucideIcon,
  MinusIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react"
import { useId, useState } from "react"
import { AgentMark } from "../../kit/marks/AgentMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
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

const MARK: Partial<Record<StageItemState, LucideIcon>> = {
  waiting: CircleIcon,
  done: CheckIcon,
  fixing: WrenchIcon,
  failed: XIcon,
  left: MinusIcon,
  "not-needed": MinusIcon,
  "not-run": CircleDashedIcon,
}

const SPOKEN: Record<StageItemState, string> = {
  waiting: "to come",
  working: "in work",
  done: "done",
  fixing: "being fixed",
  failed: "failed",
  left: "left open with a reason",
  "not-needed": "not needed",
  "not-run": "not run",
}

/** What works turns; everything else has its sign. */
function Mark({ state }: { state: StageItemState }) {
  const Icon = MARK[state]
  return (
    <span className="sl-mark" aria-hidden="true">
      {Icon ? <Icon /> : <span className="sl-turn" />}
    </span>
  )
}

function ItemRow({ item, now }: { item: StageItem; now: number }) {
  const [open, setOpen] = useState(item.open === true)
  const body = useId()
  const { detail, state, agent } = item
  const shown = open && detail !== undefined
  const words = endWords(item, now)
  const head = (
    <>
      <Mark state={state} />
      <span className="sl-title">
        {agent ? <AgentMark agent={agent} size={14} /> : null}
        <span>
          <InlineMarkdown text={item.title} />
        </span>
        <span className="sr-only">, {item.word?.toLowerCase() ?? SPOKEN[state]}</span>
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
  counted = true,
}: StageItems & {
  now: number
  /** How many are over, which goes back where a row starts again: there the rows say it alone. */
  counted?: boolean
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
        {counted ? <span className="bd-n">{doneWords(items)}</span> : null}
      </h2>
      <ol className="sl" data-testid="stage-list">
        {(folded ? items.slice(0, ROWS_SHOWN) : items).map((item) => (
          <ItemRow key={item.key} item={item} now={now} />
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
