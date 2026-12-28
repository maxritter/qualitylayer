// Under the choice in Open shared: only what it needs, what happens to a copy that is here, and the one
// button that does it.

import {
  CopyIcon,
  ExternalLinkIcon,
  HistoryIcon,
  ListChecksIcon,
  type LucideIcon,
  ShapesIcon,
} from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import type { KnownShare, OpenedShare, SharePreview } from "../../core/share/types.ts"
import type { Project } from "../api.ts"
import { FieldSelect } from "../kit/FieldSelect.tsx"
import { type ProjectFolderApi, ProjectPicker, type ProjectTarget } from "../ProjectPicker.tsx"
import { Segmented } from "../Segmented.tsx"
import { copyWords, type Version } from "./copies.ts"
import { artifactHere, firstVersion, type Purpose, type TaskCopy } from "./purpose.ts"
import { isPlan } from "./shared-page.ts"
import type { Opening } from "./use-opening.ts"

export type PlacementProps = {
  preview: SharePreview
  purpose: Purpose
  projects: Project[]
  folderApi: ProjectFolderApi | undefined
  canChoose: boolean
  target: ProjectTarget | null
  onTarget: (target: ProjectTarget) => void
  /** The tasks this version can go into, and the one that is chosen. */
  tasks: readonly TaskCopy[]
  task: TaskCopy | undefined
  onTask: (id: string) => void
  opening: Opening
  onStart: () => void
  onOpened: (opened: OpenedShare) => void
}

type FootProps = {
  words: string | null
  icon: LucideIcon
  label: string
  blocked?: boolean
  busy: boolean
  onPress: () => void
}
const Foot = ({ words, icon: Icon, label, blocked = false, busy, onPress }: FootProps) => (
  <div className="os-foot">
    <p className="os-hint">{words}</p>
    <Button
      aria-disabled={blocked || busy}
      aria-busy={busy}
      onClick={() => (blocked || busy ? undefined : onPress())}
    >
      <Icon aria-hidden="true" />
      {label}
    </Button>
  </div>
)

const Problem = ({ words }: { words: string | null }) =>
  words === null ? null : (
    <p className="os-problem" role="alert">
      {words}
    </p>
  )

function VersionChoice({
  copy,
  round,
  version,
  disabled,
  onChange,
}: {
  copy: KnownShare
  /** The number of the version that was shared. */
  round: number | null
  version: Version
  disabled: boolean
  onChange: (version: Version) => void
}) {
  const closed = copy.kind === "artifact" ? copy.why : undefined
  return (
    <div className="os-version" data-testid="shared-version">
      <Segmented
        size="md"
        label="New version or separate copy"
        value={version}
        options={[
          {
            id: "new",
            label: `New version of ${copy.title}`,
            icon: <HistoryIcon aria-hidden="true" />,
            hint: `New version of ${copy.title}`,
            disabled: disabled || closed !== undefined,
          },
          { id: "copy", label: "Separate copy", icon: <CopyIcon aria-hidden="true" />, disabled },
        ]}
        onChange={onChange}
      />
      <p className="os-hint">{closed ?? copyWords(copy, version, round)}</p>
    </div>
  )
}

function openedCopy({ project, kind, ...copy }: KnownShare): OpenedShare | null {
  if (kind !== "artifact" || !("file" in copy)) return null
  const name = copy.file.split("/").at(-1) ?? copy.file
  return { kind, project, name, file: copy.file, title: copy.title, replaced: false }
}

/** What was chosen for one copy says nothing about the copy of another project. */
const chosenFor = (
  copy: KnownShare | undefined,
  chosen: { copy: KnownShare; version: Version } | null,
): Version => (chosen !== null && chosen.copy === copy ? chosen.version : firstVersion(copy))

function Keep(props: PlacementProps) {
  const { preview, projects, folderApi, canChoose, target, onTarget, opening, onOpened } = props
  const [choosing, setChoosing] = useState(false)
  const copy = artifactHere(preview, target?.project.id)
  const [chosen, setChosen] = useState<{ copy: KnownShare; version: Version } | null>(null)
  const closed = copy?.kind === "artifact" && copy.why !== undefined
  const version = closed ? "copy" : chosenFor(copy, chosen)
  const over = version === "new" ? copy : undefined
  const same = over?.relation === "same" && !over.changedHere ? openedCopy(over) : null
  const { busy } = opening
  const save = () => void opening.open(target?.project.id, "page", over)
  return (
    <>
      <ProjectPicker
        label="Project"
        projects={projects}
        value={target}
        onChange={onTarget}
        {...(folderApi ? { api: folderApi } : {})}
        canChoose={canChoose}
        disabled={busy}
        onBusy={setChoosing}
      />
      {copy ? (
        <VersionChoice
          copy={copy}
          round={preview.round}
          version={version}
          disabled={busy}
          onChange={(next) => setChosen({ copy, version: next })}
        />
      ) : null}
      <Problem words={opening.problem} />
      <Foot
        words={target === null ? "Choose the project it goes to." : null}
        blocked={choosing || target === null || target.available === false}
        busy={busy}
        {...(same
          ? { icon: ExternalLinkIcon, label: "Open it", onPress: () => onOpened(same) }
          : {
              icon: ShapesIcon,
              label: over ? "Save as new version" : "Save as artifact",
              onPress: save,
            })}
      />
    </>
  )
}

function Update({ preview, tasks, task, onTask, opening }: PlacementProps & { task: TaskCopy }) {
  const plan = isPlan(preview)
  const { copy } = task
  return (
    <>
      {tasks.length > 1 ? (
        <div className="os-task">
          <span>Task</span>
          <FieldSelect
            label="Task"
            value={task.id}
            onChange={onTask}
            disabled={opening.busy}
            options={tasks.map(({ id, title, copy: { projectName, title: page } }) => ({
              ...{
                value: id,
                label: title,
                hint: page === title ? projectName : `${page}, ${projectName}`,
              },
              icon: <ListChecksIcon size={14} aria-hidden="true" />,
            }))}
          />
        </div>
      ) : null}
      <p className="os-hint">
        <HistoryIcon aria-hidden="true" />
        {copyWords(copy, "new", preview.round)}
      </p>
      <Problem words={opening.problem} />
      <Foot
        words={
          plan
            ? "Its agent updates the Plan. You approve it."
            : "It goes into the task, and its agent is told. Nothing is approved."
        }
        icon={HistoryIcon}
        label="Update the task"
        busy={opening.busy}
        onPress={() => void opening.open(copy.project, plan ? "plan" : "page", copy)}
      />
    </>
  )
}

/** One line about the project's own copy, which a new task leaves alone. */
function staysWords({ known }: SharePreview): string {
  const copy = known.find((each) => each.task === undefined)
  return copy ? ` Your version ${copy.round} stays.` : ""
}

export function Placement(props: PlacementProps) {
  const { preview, purpose, task, opening, onStart } = props
  if (purpose === "keep") return <Keep {...props} />
  if (purpose === "update" && task) return <Update {...props} task={task} />
  const next = isPlan(preview)
    ? "Next: project, factory and agent."
    : `Next: your words, files and agent.${staysWords(preview)}`
  return (
    <>
      <Problem words={opening.problem} />
      <Foot
        words={next}
        icon={ListChecksIcon}
        label="Continue in New task"
        busy={opening.busy}
        onPress={onStart}
      />
    </>
  )
}
