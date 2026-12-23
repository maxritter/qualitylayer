import { Plus, X } from "lucide-react"
import { useState } from "react"
import type { BoardContext, BoardReport } from "../../core/board/types.ts"
import type { Route } from "../hooks-route.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { BoardButton, CONTEXT_ICONS } from "./BoardParts.tsx"
import { CONTEXT_NAMES } from "./presentation.ts"

const REFERENCES = new Set<BoardContext["kind"]>(["artifact", "plan", "research", "story"])
const PLACEHOLDERS: Partial<Record<BoardContext["kind"], string>> = {
  link: "https://…",
  note: "Write a note",
}

/** The context being written under "Add context"; Save includes it even before "Add to idea". */
export function usePendingContext(sources: BoardContext[] | undefined) {
  const [kind, setKind] = useState<BoardContext["kind"]>("feedback")
  const [text, setText] = useState("")
  const [source, setSource] = useState("")
  const [choice, setChoice] = useState("")
  const [open, setOpen] = useState(false)
  const options = sources?.filter((item) => item.kind === kind) ?? []
  const isReference = REFERENCES.has(kind)
  const written: BoardContext | undefined = text.trim()
    ? { kind, text: text.trim(), ...(source.trim() ? { source: source.trim() } : {}) }
    : undefined
  const picked = choice ? options[Number(choice) - 1] : undefined
  return {
    kind,
    choose: (next: BoardContext["kind"]) => {
      setKind(next)
      setChoice("")
    },
    text,
    setText,
    source,
    setSource,
    choice,
    setChoice,
    open,
    setOpen,
    options,
    isReference,
    value: isReference ? picked : written,
    clear: () => {
      setText("")
      setSource("")
      setChoice("")
      setOpen(false)
    },
  }
}

type PendingContext = ReturnType<typeof usePendingContext>

/** A card takes one Product story, so the kind is offered only while it has none. */
function contextKinds(context: BoardContext[], sources: BoardContext[] | undefined) {
  const isStory = (item: BoardContext) => item.kind === "story"
  const offersStory = !context.some(isStory) && sources?.some(isStory)
  return Object.entries(CONTEXT_NAMES).filter(([id]) => id !== "story" || offersStory)
}

function SourceSelect({ pending }: { pending: PendingContext }) {
  const { options, choice, setChoice } = pending
  return (
    <select aria-label="Source" value={choice} onChange={(event) => setChoice(event.target.value)}>
      <option value="">{options.length ? "Choose a source" : "No sources available"}</option>
      {options.map((item, index) => (
        <option key={`${item.ref}:${item.section}`} value={index + 1}>
          {item.text}
        </option>
      ))}
    </select>
  )
}

export function AddContext({
  pending,
  context,
  sources,
  add,
}: {
  pending: PendingContext
  context: BoardContext[]
  sources?: BoardContext[]
  add: (item: BoardContext) => void
}) {
  const { kind, isReference, value } = pending
  return (
    <Disclosure
      head="Add context"
      open={pending.open}
      onToggle={(event) => pending.setOpen(event.currentTarget.open)}
    >
      <div className="bb-row">
        <select
          aria-label="Context type"
          value={kind}
          onChange={(event) => pending.choose(event.target.value as BoardContext["kind"])}
        >
          {contextKinds(context, sources).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        {isReference && <SourceSelect pending={pending} />}
        {kind === "feedback" && (
          <input
            aria-label="Feedback source"
            placeholder="Source"
            value={pending.source}
            onChange={(event) => pending.setSource(event.target.value)}
          />
        )}
      </div>
      {!isReference && (
        <textarea
          aria-label="Context"
          rows={3}
          value={pending.text}
          onChange={(event) => pending.setText(event.target.value)}
          placeholder={PLACEHOLDERS[kind] ?? "Paste feedback"}
        />
      )}
      <BoardButton
        icon={Plus}
        disabled={!value}
        onClick={() => {
          if (!value) return
          add(value)
          pending.clear()
        }}
      >
        Add to idea
      </BoardButton>
    </Disclosure>
  )
}

function evidenceRoute(item: BoardContext, project: string): Route | null {
  if (!item.ref) return null
  switch (item.kind) {
    case "plan":
      return { view: "task", id: item.ref, doc: item.section ?? null }
    case "artifact":
      return { view: "artifact", project, file: item.ref, at: item.section }
    case "story":
    case "research":
      return {
        view: "product",
        project,
        tab: item.kind === "research" ? "research" : "prd",
        record: item.ref.split(":").at(-1),
      }
    default:
      return null
  }
}

function EvidenceText({
  item,
  route,
  available,
  go,
}: {
  item: BoardContext
  route: Route | null
  available: boolean
  go: (route: Route) => void
}) {
  if (route && available)
    return (
      <button className="bb-context-link" type="button" onClick={() => go(route)}>
        {item.text}
      </button>
    )
  const link = item.ref ?? item.text
  if (item.kind === "link" && /^https?:\/\//i.test(link))
    return (
      <a href={link} target="_blank" rel="noreferrer">
        {item.text}
      </a>
    )
  return (
    <p>
      {item.text}
      {route && !available && <small className="bb-unavailable">Source unavailable</small>}
    </p>
  )
}

function Evidence({
  item,
  available = true,
  project,
  go,
  remove,
}: {
  item: BoardContext
  available?: boolean
  project: string
  go: (route: Route) => void
  remove?: () => void
}) {
  const Icon = CONTEXT_ICONS[item.kind]
  return (
    <div className="bb-evidence">
      <Icon size={17} />
      <div>
        <div className="bb-evidence-title">
          {CONTEXT_NAMES[item.kind]}
          {item.source && <small>{item.source}</small>}
        </div>
        <EvidenceText
          item={item}
          route={evidenceRoute(item, project)}
          available={available}
          go={go}
        />
      </div>
      {remove && (
        <BoardButton
          className="bb-push"
          label={`Remove ${CONTEXT_NAMES[item.kind].toLowerCase()}`}
          icon={X}
          quiet
          onClick={remove}
        />
      )}
    </div>
  )
}

export function EvidenceList({
  reports,
  context,
  sources,
  project,
  go,
  remove,
}: {
  reports: BoardReport[]
  context: BoardContext[]
  sources?: BoardContext[]
  project: string
  go: (route: Route) => void
  /** Given while the card can be edited. */
  remove?: (index: number) => void
}) {
  const isListed = (item: BoardContext) =>
    !item.ref || !sources || sources.some(({ kind, ref }) => kind === item.kind && ref === item.ref)
  return (
    <div className="bb-evidence-list">
      {reports.map((report) => (
        <Evidence
          key={report.id}
          item={{ kind: "feedback", text: report.text, source: report.source }}
          project={project}
          go={go}
        />
      ))}
      {context.map((item, index) => (
        <Evidence
          // biome-ignore lint/suspicious/noArrayIndexKey: Ordered evidence may contain identical records and has no IDs.
          key={`${item.kind}-${index}`}
          item={item}
          available={isListed(item)}
          project={project}
          go={go}
          remove={remove && (() => remove(index))}
        />
      ))}
    </div>
  )
}
