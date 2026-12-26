import {
  BotIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CirclePlayIcon,
  EyeIcon,
  FilePlusIcon,
  FileTextIcon,
  FolderIcon,
  GlobeIcon,
  ListChecksIcon,
  ListPlusIcon,
  ListTodoIcon,
  ListXIcon,
  type LucideIcon,
  MessageCircleQuestionIcon,
  PencilLineIcon,
  PlugIcon,
  SearchIcon,
  SendIcon,
  SparklesIcon,
  TerminalIcon,
  WrenchIcon,
} from "lucide-react"
import { Fragment, type ReactNode, useId, useState } from "react"
import { ScrollPre } from "@/components/ui/scroll-stop"
import type { ToolKind } from "../../../core/conversation/types.ts"
import { ownValue } from "../../../core/own-value.ts"
import { FileIcon } from "../../kit/marks/index.ts"
import { WhoMark } from "../../kit/WhoMark.tsx"
import { chipOf } from "./chips.ts"
import { qualityCommand, qualityLine, type Row, resultOf, toolName, verbOf } from "./model.ts"
import type { ThinkingVisibility } from "./thinking.ts"

export const ICONS: Record<ToolKind, LucideIcon> = {
  read: FileTextIcon,
  write: FilePlusIcon,
  edit: PencilLineIcon,
  search: SearchIcon,
  list: FolderIcon,
  shell: TerminalIcon,
  web: GlobeIcon,
  subagent: BotIcon,
  todo: ListTodoIcon,
  qualitylayer: ListChecksIcon,
  mcp: PlugIcon,
  other: WrenchIcon,
}

/** A task call wears the mark of what it did to the task. */
const TASK_ICONS: Record<string, LucideIcon> = {
  created: ListPlusIcon,
  started: CirclePlayIcon,
  completed: CircleCheckIcon,
  removed: ListXIcon,
}

/** The agents' own tools that are common enough to have a mark of their own. */
const TOOL_ICONS: Record<string, LucideIcon> = {
  Skill: SparklesIcon,
  ToolSearch: SearchIcon,
  SendMessage: SendIcon,
  Monitor: EyeIcon,
  AskUserQuestion: MessageCircleQuestionIcon,
}

function iconOf(row: Row): LucideIcon {
  if (row.tool === "todo") return ownValue(TASK_ICONS, row.detail) ?? ICONS.todo
  if (row.tool === "other") return ownValue(TOOL_ICONS, row.name) ?? ICONS.other
  return ICONS[row.tool]
}

/** What the log needs beyond the events: names, the checkout for shorter paths, and the two jumps. */
export type LogContext = {
  agentName: string
  /** Whose mark goes before the name. */
  agent?: string
  /** Child user-role entries may be coordinator briefs rather than the person’s own words. */
  userName?: string
  cwd: string
  task?: string
  onShowTerminal(): void
  /** Opens a task document in the Reader; when missing the path is shown and nothing opens. */
  onOpenTaskFile?(task: string, name: string): void
  /** Reads events whole that arrived shortened; false when it did not work. */
  showMore?(ids: readonly string[]): Promise<boolean>
  /** Calls of subagents the window lists on its own: the log does not draw them a second time. */
  hidden?: ReadonlySet<string>
  thinking?: ThinkingVisibility
  /** The buttons under the latest failure of a conversation that grew too long. */
  errorActions?: ErrorActions
}

export type ErrorActions = {
  /** The failure they belong to. */
  id: string
  offered: readonly ("compact" | "fresh")[]
  /** The person cannot run them now (sending, the agent works, another window controls it). */
  disabled: boolean
  /** The command that is running. */
  running?: "compact" | "fresh"
  run(action: "compact" | "fresh"): void
}

/** The rest of a text that arrived shortened. */
export function ShowMore({ ids, ctx }: { ids: readonly string[]; ctx: LogContext }) {
  const [state, setState] = useState<"idle" | "reading" | "failed">("idle")
  if (ids.length === 0 || !ctx.showMore) return null
  const read = async () => {
    setState("reading")
    setState((await ctx.showMore?.(ids)) ? "idle" : "failed")
  }
  return (
    <p className="cv-more">
      <button type="button" className="q-link" disabled={state === "reading"} onClick={read}>
        {state === "reading" ? "Reading…" : "Show more"}
      </button>
      {state === "failed" ? " The rest couldn’t be read. Try again." : null}
    </p>
  )
}

export function Disclosure({
  open,
  onToggle,
  className,
  id,
  children,
}: {
  open: boolean
  onToggle(): void
  className: string
  id: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={className}
      aria-expanded={open}
      aria-controls={open ? id : undefined}
      onClick={onToggle}
    >
      {children}
      <ChevronRightIcon size={13} className={`cv-chev${open ? " open" : ""}`} aria-hidden="true" />
    </button>
  )
}

/** A path inside the checkout is shown from the checkout. */
export function shown(row: Row, cwd: string): string | undefined {
  const target = row.target
  if (target === undefined || !["read", "write", "edit", "list"].includes(row.tool)) return target
  const prefix = cwd.replace(/\/$/, "")
  return cwd && target.startsWith(`${prefix}/`) ? target.slice(prefix.length + 1) : target
}

export function Lead({ row }: { row: Row }) {
  if (row.running) return <WhoMark who="agent" running />
  if (row.done && row.ok === false) return <WhoMark who="stop" />
  const Icon = iconOf(row)
  return <Icon size={14} aria-hidden="true" />
}

/** The details a row opens to: its output, and its input when that says more than the row. */
function details(row: Row): { label: string; text: string }[] {
  const out: { label: string; text: string }[] = []
  if (row.input && ["mcp", "other", "web", "todo"].includes(row.tool))
    out.push({ label: "Input", text: row.input })
  if (row.tool === "qualitylayer") out.push({ label: "Command", text: qualityCommand(row) })
  if (row.output) out.push({ label: row.ok === false ? "Error" : "Output", text: row.output })
  return out
}

/** A row's target in code, with the mark of its kind in front when it names a file. */
export function Target({ text, file, title }: { text: string; file: boolean; title?: string }) {
  const named = file && chipOf(text)?.kind === "file"
  return (
    <code title={title ?? text} className={named ? "cv-file" : undefined}>
      {named ? <FileIcon path={text} size={12} /> : null}
      {named ? <span>{text}</span> : text}
    </code>
  )
}

/**
 * What a call was about, as the terminal shows it: the command, the file or pattern, a task's words. A
 * QualityLayer call names its subcommand; a tool the view has no verb for, its name and its main argument.
 */
function Subject({ row, target }: { row: Row; target?: string }) {
  if (row.tool === "qualitylayer")
    return (
      <Target text={row.detail || target || row.name} file={false} title={qualityCommand(row)} />
    )
  if (row.tool === "other" || row.tool === "mcp") {
    const argument = target || row.detail
    return (
      <span className="cv-what" title={row.name}>
        <span className="cv-tn">{toolName(row)}</span>
        {argument ? (
          <>
            {" "}
            <code>{argument}</code>
          </>
        ) : null}
      </span>
    )
  }
  // A task is its own words, not a command: the verb says what the call did to it.
  if (row.tool === "todo")
    return (
      <span className="cv-what" title={target}>
        {target}
      </span>
    )
  const text = target || row.detail
  return text ? <Target text={text} file /> : <span className="cv-what">{row.name}</span>
}

export function ToolRow({
  row,
  ctx,
  nested = false,
}: {
  row: Row
  ctx: LogContext
  nested?: boolean
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const body = details(row)
  const target = shown(row, ctx.cwd)
  const quality = row.tool === "qualitylayer"
  const cls = `cv-tool${nested ? " nested" : ""}${quality ? " cv-ql" : ""}`
  const lead = (
    <span className="cv-ic">
      <Lead row={row} />
    </span>
  )
  const said = quality ? qualityLine(row) : undefined
  // A QualityLayer step reads as its result in words; the command is its tooltip and its details.
  const text =
    said !== undefined ? (
      <span className="cv-what cv-said" title={qualityCommand(row)}>
        {said}
      </span>
    ) : (
      <>
        <b>{quality ? "QualityLayer" : verbOf(row.tool, row.running, row.detail)}</b>
        <Subject row={row} target={target} />
        <span className="cv-res">{resultOf(row)}</span>
      </>
    )
  if (body.length === 0)
    return (
      <div className={cls}>
        {lead}
        {text}
        <span className="cv-chev-space" />
      </div>
    )
  return (
    <div className="cv-tool-wrap">
      <Disclosure open={open} onToggle={() => setOpen(!open)} className={cls} id={id}>
        {lead}
        {text}
      </Disclosure>
      {open ? (
        <div className="cv-body" id={id}>
          {body.map((part) => (
            <Fragment key={part.label}>
              <span className="cv-label">{part.label}</span>
              <ScrollPre name={part.label}>{part.text}</ScrollPre>
            </Fragment>
          ))}
          <ShowMore ids={row.more} ctx={ctx} />
        </div>
      ) : null}
    </div>
  )
}
