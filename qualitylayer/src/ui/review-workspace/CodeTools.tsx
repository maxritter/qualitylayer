// What the open code needs, in the row of the steps: how much is viewed, the file before and after, and
// one menu for how it is read. What was a toolbar of its own is in that menu.

import {
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  CodeXmlIcon,
  Columns2Icon,
  FileIcon,
  FileTextIcon,
  LayersIcon,
  ListFilterIcon,
  ListTreeIcon,
  type LucideIcon,
  PanelLeftIcon,
  RefreshCwIcon,
  Rows2Icon,
  SlidersHorizontalIcon,
  WorkflowIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { WalkRound } from "../../core/review/walkthrough.ts"
import { MenuHead } from "../shell/bar-menu.tsx"
import { BarPlace } from "../shell/bar-slots.tsx"
import type { DiffLayout } from "./code-window.ts"
import type { MarkdownMode, ReadingMode } from "./reading.ts"

type Choice = {
  label: string
  icon: LucideIcon
  on: boolean
  pick: () => void
  disabled?: boolean
  title?: string
}
type Group = { name: string; choices: readonly Choice[] }

export type Reading = {
  /** The file in view and how many there are; -1 while none is chosen. */
  index: number
  count: number
  onGo: (offset: number) => void
  only: boolean
  onOnly: (only: boolean) => void
  mode: ReadingMode
  onMode: (mode: ReadingMode) => void
  layout: DiffLayout
  markdown: boolean
  format: MarkdownMode
  onFormat: (format: MarkdownMode) => void
  modified: boolean
  tree: boolean
  onTree: () => void
  rounds: readonly WalkRound[] | undefined
  sinceRound: string | null
  onSinceRound: (revision: string | null) => void
  hasDiagrams: boolean
  diagrams: boolean
  onDiagrams: () => void
}

const filesGroup = ({ only, onOnly, mode }: Reading): Group => ({
  name: "Files",
  choices: [
    {
      label: "All files",
      icon: ListTreeIcon,
      on: !only,
      pick: () => onOnly(false),
      disabled: mode === "file",
    },
    { label: "One file", icon: FileIcon, on: only, pick: () => onOnly(true) },
  ],
})

const modeGroup = ({ mode, onMode }: Reading): Group => ({
  name: "Show",
  choices: [
    { label: "Diff", icon: ListFilterIcon, on: mode === "diff", pick: () => onMode("diff") },
    { label: "Full file", icon: FileTextIcon, on: mode === "file", pick: () => onMode("file") },
  ],
})

function layoutGroup(reading: Reading): Group | null {
  const { mode, only, modified, layout, markdown, format, onFormat } = reading
  const title = layout.fits ? { title: "Follows the width until you choose one" } : {}
  if (mode === "diff" && (!only || modified))
    return {
      name: "Layout",
      choices: [
        {
          label: "Split",
          icon: Columns2Icon,
          on: layout.split,
          pick: () => layout.choose(true),
          ...title,
        },
        {
          label: "Unified",
          icon: Rows2Icon,
          on: !layout.split,
          pick: () => layout.choose(false),
          ...title,
        },
      ],
    }
  if (mode !== "file" || !markdown) return null
  return {
    name: "Markdown",
    choices: [
      {
        label: "Source",
        icon: CodeXmlIcon,
        on: format === "source",
        pick: () => onFormat("source"),
      },
      {
        label: "Rendered",
        icon: BookOpenIcon,
        on: format === "rendered",
        pick: () => onFormat("rendered"),
      },
    ],
  }
}

function roundsGroup({ rounds = [], sinceRound, onSinceRound }: Reading): Group | null {
  const [before, latest] = rounds.slice(-2)
  if (before === undefined || latest === undefined) return null
  const since = sinceRound === before.revision
  return {
    name: "Round",
    choices: [
      { label: `Round ${latest.n}`, icon: LayersIcon, on: !since, pick: () => onSinceRound(null) },
      {
        label: `Since round ${before.n} (${before.files.length})`,
        icon: ClockIcon,
        on: since,
        pick: () => onSinceRound(before.revision),
      },
    ],
  }
}

const besideGroup = ({ tree, onTree, hasDiagrams, diagrams, onDiagrams }: Reading): Group => ({
  name: "Beside it",
  choices: [
    { label: "File tree", icon: PanelLeftIcon, on: tree, pick: onTree },
    ...(hasDiagrams
      ? [{ label: "Change flow", icon: WorkflowIcon, on: diagrams, pick: onDiagrams }]
      : []),
  ],
})

function ViewMenu({ reading }: { reading: Reading }) {
  const groups = [filesGroup, modeGroup, layoutGroup, roundsGroup, besideGroup].flatMap(
    (make) => make(reading) ?? [],
  )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button size="sm" variant="ghost" title="How the code is shown" data-testid="code-view" />
        }
      >
        <SlidersHorizontalIcon size={14} aria-hidden="true" />
        View
        <ChevronDownIcon size={13} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="tb-menu rw-view-menu">
        {groups.map(({ name, choices }, at) => (
          <DropdownMenuGroup key={name} aria-label={name}>
            {at > 0 ? <DropdownMenuSeparator /> : null}
            <MenuHead>{name}</MenuHead>
            {choices.map(({ label, icon: Icon, on, pick, disabled = false, title }) => (
              <DropdownMenuItem
                key={label}
                role={name === "Beside it" ? "menuitemcheckbox" : "menuitemradio"}
                aria-checked={on}
                disabled={disabled}
                title={title}
                onClick={pick}
              >
                <Icon aria-hidden="true" />
                <span className="flex-1">{label}</span>
                {on ? <CheckIcon aria-hidden="true" /> : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function NextFile({ index, count, onGo }: Pick<Reading, "index" | "count" | "onGo">) {
  const at = index < 0 ? "Choose a file" : `File ${index + 1} of ${count}`
  const steps = [
    { label: "Previous file", Icon: ChevronUpIcon, by: -1, end: index <= 0 },
    { label: "Next file", Icon: ChevronDownIcon, by: 1, end: index < 0 || index >= count - 1 },
  ]
  return steps.map(({ label, Icon, by, end }) => (
    <button
      key={label}
      type="button"
      className="tb-ic"
      aria-label={label}
      title={`${label} · ${at}`}
      disabled={end}
      onClick={() => onGo(by)}
    >
      <Icon size={15} aria-hidden="true" />
    </button>
  ))
}

export function CodeTools({
  viewed,
  total,
  newer,
  onNewest,
  reading,
}: {
  viewed: number
  total: number
  /** Files that have a newer version than the one that is open. */
  newer: number
  onNewest: () => void
  reading: Reading
}) {
  const files = newer === 1 ? "1 file" : `${newer} files`
  return (
    <BarPlace>
      <span className="tb-code-tools">
        {newer > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            title={`There is a newer version of ${files}. Show it`}
            data-testid="newer-version"
            onClick={onNewest}
          >
            <RefreshCwIcon size={14} aria-hidden="true" />
            <span className="tb-w1">Newer version of {files} ·</span> Show newest
          </Button>
        ) : null}
        <span className="tb-says" data-testid="review-progress">
          <span>
            {viewed} of {total}
            <span className="tb-w2"> viewed</span>
          </span>
        </span>
        <NextFile {...reading} />
        <ViewMenu reading={reading} />
      </span>
    </BarPlace>
  )
}
