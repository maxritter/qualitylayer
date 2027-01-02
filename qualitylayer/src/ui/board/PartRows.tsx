// A large change on the Board: one row for each part, with where it stands, its repository, its agent and
// its pull request. The card keeps them short; its dialog says what each one waits for.

import {
  Check,
  CircleAlert,
  CircleSlash,
  Clock3,
  GitPullRequest,
  LoaderCircle,
  LockKeyhole,
  type LucideIcon,
  Network,
  UserRound,
} from "lucide-react"
import type { ReactNode } from "react"
import { pullOf } from "../../core/board/progress-pull.ts"
import { repositoryName, shippedOf } from "../../core/board/search.ts"
import type { BoardCard, BoardState } from "../../core/board/types.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import { projectFacts } from "../sidebar/project-model.ts"
import { type PartMark, partRow } from "./large-change.ts"

const ICONS: Record<PartMark, LucideIcon> = {
  shipped: Check,
  work: LoaderCircle,
  you: UserRound,
  failed: CircleAlert,
  waits: LockKeyhole,
  next: Clock3,
  dropped: CircleSlash,
}

export type Parts = { board: BoardState; cards: BoardCard[]; open: (part: BoardCard) => void }

export function LargeChangeChip() {
  return (
    <span className="bb-label bb-large" title="Large change">
      <Network size={11} aria-hidden="true" />
      <span>Large change</span>
    </span>
  )
}

/** On a part's own tile: the large change it belongs to. */
export function PartOfChip({ id }: { id?: string }) {
  if (!id) return null
  return (
    <span className="bb-label" title={`Part of ${id}`}>
      <Network size={11} aria-hidden="true" />
      <span>{id}</span>
    </span>
  )
}

export function PartsCount({ cards }: Pick<Parts, "cards">) {
  const { shipped, of } = shippedOf(cards)
  return (
    <span className="bb-slice" title={`${shipped} of ${of} parts shipped`}>
      {shipped} of {of}
    </span>
  )
}

/** The other repository a part builds in: its tile, and in the dialog its name. */
function Repository({ part, named }: { part: BoardCard; named?: boolean }) {
  const looks = useProjectLooks()
  if (!part.repository) return null
  const name = repositoryName(part.repository)
  const { letters, color, label } = projectFacts({ id: part.repository, name }, looks)
  return (
    <span className="bb-part-fact">
      <ProjectTile letters={letters} color={color} size="row" label={named ? undefined : label} />
      {named && label}
    </span>
  )
}

/** The pull request on its host; it opens there, whatever the row around it does. */
function PullLink({ part }: { part: BoardCard }) {
  const pull = pullOf(part)
  if (!pull) return null
  const name = pull.number === null ? "Pull request" : `#${pull.number}`
  return (
    <a
      className="bb-part-pull"
      href={pull.url}
      target="_blank"
      rel="noreferrer"
      title={`Pull request ${name}, ${pull.state}`}
      onClick={(event) => event.stopPropagation()}
    >
      <GitPullRequest size={12} aria-hidden="true" />
      <span>{name}</span>
    </a>
  )
}

function PartRow({
  part,
  parts: { board, open },
  full,
}: {
  part: BoardCard
  parts: Parts
  full?: boolean
}) {
  const { mark, words } = partRow(board, part)
  const Icon = ICONS[mark]
  const facts: ReactNode = (
    <>
      <Repository part={part} named={full} />
      <PullLink part={part} />
    </>
  )
  return (
    <li className="bb-part" data-mark={mark}>
      <Icon size={14} aria-hidden="true" />
      <span className="bb-part-text">
        <button type="button" title={`${part.id} · ${words}`} onClick={() => open(part)}>
          {part.title}
        </button>
        {full && (
          <small>
            {words}
            {facts}
          </small>
        )}
      </span>
      <span className="bb-part-end">
        {!full && facts}
        {(mark === "work" || mark === "you") && <AgentMark agent={part.agent} />}
      </span>
    </li>
  )
}

export function PartRows({ parts, full }: { parts?: Parts; full?: boolean }) {
  if (!parts?.cards.length) return null
  return (
    <ul className={full ? "bb-parts bb-parts-full" : "bb-parts"} aria-label="Parts">
      {parts.cards.map((part) => (
        <PartRow key={part.id} part={part} parts={parts} full={full} />
      ))}
    </ul>
  )
}
