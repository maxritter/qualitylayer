// The draft an agent made of this factory: what it does to the stages, its text one click away, what
// it newly allows, what keeps it from being saved, and the two ways out.
import {
  CheckIcon,
  EyeOffIcon,
  FileDiffIcon,
  FolderGit2Icon,
  HandIcon,
  type LucideIcon,
  PencilLineIcon,
  RepeatIcon,
  ScrollTextIcon,
  SendIcon,
  SquareTerminalIcon,
  Trash2Icon,
  WorkflowIcon,
  ZapIcon,
} from "lucide-react"
import { useState } from "react"
import type { Loosening } from "../../core/factory/allowed.ts"
import type { FactoryDiagnostic, FactoryDraftState } from "../../factory-contracts.ts"
import { Button } from "../components/ui/button.tsx"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx"
import { WithCode } from "../setup-parts.tsx"
import { countMarks, type DrawnStage, type StageMark } from "./draft-marks.ts"
import { plainProblems } from "./draft-problems.ts"
import { plural } from "./factory-helpers.ts"

const MARKS: readonly StageMark[] = ["new", "changed", "removed"]
const SHOWN_PROBLEMS = 3

/** "1 new stage, 2 changed", or the files where no stage is different. */
function DraftSummary({
  stages,
  draft,
}: {
  stages: readonly DrawnStage[]
  draft: FactoryDraftState
}) {
  const counts = MARKS.map((mark) => [mark, countMarks(stages, mark)] as const).filter(
    ([, count]) => count > 0,
  )
  if (counts.length === 0)
    return <span className="fac-ready-detail">{plural(draft.files.length, "file")} changed</span>
  return (
    <ul className="fac-draft-marks" aria-label="Stages in this draft">
      {counts.map(([mark, count]) => (
        <li key={mark} data-mark={mark}>
          {count} {mark}
        </li>
      ))}
    </ul>
  )
}

const LOOSER_ICONS: Readonly<Record<Loosening["what"], LucideIcon>> = {
  approval: HandIcon,
  review: EyeOffIcon,
  check: EyeOffIcon,
  command: SquareTerminalIcon,
  script: ScrollTextIcon,
  event: ZapIcon,
  outward: SendIcon,
  repositories: FolderGit2Icon,
}
const SHOWN_LOOSER = 6

/** What the factory may do from now on that it may not do today, before the person presses Use it. */
function NewlyAllowed({ looser }: { looser: readonly Loosening[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? looser : looser.slice(0, SHOWN_LOOSER)
  return (
    <div className="fac-draft-row fac-draft-allows">
      <strong>Newly allowed</strong>
      <ul aria-label="What this draft newly allows">
        {shown.map(({ what, where, because }) => {
          const Icon = because.endsWith("rounds") ? RepeatIcon : LOOSER_ICONS[what]
          return (
            <li key={`${where} ${because}`} title={where}>
              <Icon size={14} className="fac-draft-allows-icon" aria-hidden="true" />
              <span>
                <WithCode text={because} />
              </span>
            </li>
          )
        })}
      </ul>
      {shown.length < looser.length ? (
        <Button size="xs" variant="ghost" onClick={() => setAll(true)}>
          {looser.length - shown.length} more
        </Button>
      ) : null}
    </div>
  )
}

function Problems({ problems }: { problems: readonly FactoryDiagnostic[] }) {
  const plain = plainProblems(problems)
  const more = plain.length - SHOWN_PROBLEMS
  return (
    <ul className="fac-draft-problems" aria-label="What keeps this draft from being saved">
      {plain.slice(0, SHOWN_PROBLEMS).map((problem) => (
        <li key={problem.key}>
          <span>{problem.words}</span>
          <code>{problem.at}</code>
        </li>
      ))}
      {more > 0 ? <li>{more} more</li> : null}
    </ul>
  )
}

export function FactoryDraftBar({
  draft,
  stages,
  moved,
  showsChanges,
  busy,
  agentWorks,
  onShowChanges,
  onAsk,
  onMerge,
  onSave,
  onDiscard,
}: {
  draft: FactoryDraftState
  stages: readonly DrawnStage[]
  /** Files the repository changed since the draft began, once a save ran into them. */
  moved: readonly string[]
  /** The page below shows the changed lines now. */
  showsChanges: boolean
  busy: boolean
  /** The agent's session is open: Discard stops it. */
  agentWorks: boolean
  onShowChanges: () => void
  onAsk: (text: string) => void
  /** Has the open session bring the repository's changes into the draft. */
  onMerge?: () => void
  onSave: (over: boolean) => void
  onDiscard: () => void
}) {
  const [asking, setAsking] = useState(false)
  const { problems, looser = [] } = draft
  const askToFix = () =>
    onAsk(
      `The draft cannot be saved yet. Please fix:\n${problems
        .map((p) => `- ${p.file}${p.line ? `:${p.line}` : ""}: ${p.message}`)
        .join("\n")}`,
    )
  return (
    <section className="fac-draft" aria-label="Draft" data-testid="factory-draft">
      <div className="fac-draft-row">
        <span className="fac-ready-state">
          <PencilLineIcon size={14} aria-hidden="true" />
          The agent's draft
        </span>
        <DraftSummary stages={stages} draft={draft} />
        <div className="fac-ready-actions">
          <Button size="xs" variant="ghost" onClick={onShowChanges}>
            {showsChanges ? (
              <WorkflowIcon size={13} aria-hidden="true" />
            ) : (
              <FileDiffIcon size={13} aria-hidden="true" />
            )}
            {showsChanges ? "Show the drawing" : "Show changes"}
          </Button>
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => setAsking(true)}>
            <Trash2Icon size={13} aria-hidden="true" />
            Discard…
          </Button>
          <Button
            size="xs"
            variant="default"
            disabled={busy || !draft.valid}
            onClick={() => onSave(false)}
          >
            <CheckIcon size={13} aria-hidden="true" />
            Use it
          </Button>
        </div>
      </div>
      {looser.length > 0 ? <NewlyAllowed looser={looser} /> : null}
      {problems.length > 0 ? (
        <div className="fac-draft-row" data-tone="danger" role="status">
          <Problems problems={problems} />
          <Button size="xs" variant="outline" onClick={askToFix}>
            Ask the agent to fix
          </Button>
        </div>
      ) : null}
      {moved.length > 0 ? (
        <div className="fac-draft-row" role="alert">
          <span>{moved.join(", ")} changed since this draft began.</span>
          <div className="fac-ready-actions">
            {onMerge ? (
              <Button size="xs" variant="outline" disabled={busy} onClick={onMerge}>
                Ask the agent to merge
              </Button>
            ) : null}
            <Button size="xs" variant="outline" disabled={busy} onClick={() => onSave(true)}>
              Save over it
            </Button>
          </div>
        </div>
      ) : null}
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="sm:max-w-[420px]" data-testid="factory-discard">
          <DialogHeader>
            <DialogTitle>Discard this draft?</DialogTitle>
            <DialogDescription>
              The factory stays as it is.
              {agentWorks ? " The agent stops." : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setAsking(false)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                setAsking(false)
                onDiscard()
              }}
            >
              Discard
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
