// The model, effort and permission choices under the message box. Each opens the sheet that changes
// them; a change resumes the same native conversation at a host-accepted boundary. A change that waits
// shows its requested value with a clock, a failed one the running value with an alert; where the settings
// cannot be changed from here the chips are plain text.

import { ChevronDownIcon, CircleAlertIcon, ClockIcon } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { AgentMark } from "../../kit/marks/index.ts"
import {
  effortKind,
  effortLabel,
  type PendingChange,
  type PermissionChoice,
  pendingChange,
  permissionChoices,
  permissionLabel,
  sessionSource,
} from "./footer-values.ts"
import {
  EffortGlyph,
  PermissionGlyph,
  type SessionSettingsProps,
  SheetBody,
} from "./SessionSheet.tsx"
import type { DraftField } from "./session-values.ts"

export type { SessionSettingsProps } from "./SessionSheet.tsx"

/** Why a chip is text and not a button when the window itself is the reason. */
const WATCHING = "This window can only watch the session"

type ChipState = {
  interactive: boolean
  reason: string | undefined
  change: PendingChange | undefined
}

/** A chip's last picture: the chevron of a menu, a clock while a change waits, an alert once it failed. */
function Trail({ mark }: { mark: "pending" | "failed" | undefined }) {
  if (mark === "failed")
    return <CircleAlertIcon className="cv-mark cv-mark-failed" size={12} aria-hidden="true" />
  if (mark === "pending") return <ClockIcon className="cv-mark" size={12} aria-hidden="true" />
  return <ChevronDownIcon size={12} aria-hidden="true" />
}

function Chip({
  field,
  section,
  text,
  state,
  children,
  className,
  title,
  onChoose,
}: {
  /** The chip's name, spoken before its value: Model, Effort, Permissions. */
  field: string
  section: DraftField
  text: string
  state: ChipState
  children: ReactNode
  className?: string
  title?: string | undefined
  onChoose(): void
}) {
  const classes = `cv-pick${className ? ` ${className}` : ""}`
  const mark = state.change?.fields.has(section)
    ? state.change.failed
      ? "failed"
      : "pending"
    : undefined
  const note = mark ? state.change?.note : undefined
  const spoken = [
    [field, text].filter(Boolean).join(" "),
    note && `${note.charAt(0).toLowerCase()}${note.slice(1)}`,
    "change",
  ]
  // Where the settings cannot be changed here a chip is text: no chevron, no button, and the reason as its tooltip.
  if (!state.interactive)
    return (
      <span className={`${classes} cv-pick-static`} data-mark={mark} title={note ?? state.reason}>
        {field ? <span className="sr-only">{field} </span> : null}
        {children}
        <span>{text}</span>
        {mark ? (
          <>
            <Trail mark={mark} />
            <span className="sr-only"> · {note}</span>
          </>
        ) : null}
      </span>
    )
  return (
    <PopoverTrigger
      render={
        <button
          type="button"
          className={classes}
          data-mark={mark}
          aria-label={spoken.filter(Boolean).join(" · ")}
          title={note ?? title}
          onClick={onChoose}
        />
      }
    >
      {children}
      <span>{text}</span>
      <Trail mark={mark} />
    </PopoverTrigger>
  )
}

/** A thin line between two chips. */
const Separator = () => <span className="cv-pick-sep" aria-hidden="true" />

type ChipProps = {
  run: SessionSettingsProps["run"]
  unavailable: boolean
  state: ChipState
  onChoose(): void
}

function ModelChip({ run, name, unavailable, state, onChoose }: ChipProps & { name: string }) {
  const text = unavailable ? "Model unavailable" : name
  return (
    <Chip
      className="cv-pick-model"
      field={unavailable ? "" : "Model"}
      section="model"
      text={text}
      state={state}
      title={text}
      onChoose={onChoose}
    >
      <AgentMark agent={run.agent} size={13} />
    </Chip>
  )
}

function EffortChip({
  effort,
  unavailable,
  state,
  onChoose,
}: {
  effort: string | undefined
  unavailable: boolean
  state: ChipState
  onChoose(): void
}) {
  const text = effort ? effortLabel(effort) : unavailable ? "Effort unavailable" : "Default effort"
  return (
    <Chip
      field={text.startsWith("Effort ") ? "" : "Effort"}
      section="effort"
      text={text}
      state={state}
      onChoose={onChoose}
    >
      <EffortGlyph effort={effort} size={13} />
    </Chip>
  )
}

function PermissionChip({
  choice,
  text,
  state,
  onChoose,
}: {
  choice: PermissionChoice | undefined
  text: string
  state: ChipState
  onChoose(): void
}) {
  return (
    <Chip
      className={choice?.bypass ? "bypass" : undefined}
      field="Permissions"
      section="perm"
      text={text}
      state={state}
      title={choice?.hint}
      onChoose={onChoose}
    >
      <PermissionGlyph icon={choice?.icon ?? "sliders"} size={13} />
    </Chip>
  )
}

export function SessionSettings(props: SessionSettingsProps) {
  const { run, editable, openRequest, onOpenHandled } = props
  const [open, setOpen] = useState(false)
  const [section, setSection] = useState<"model" | "effort" | "perm">("model")
  const group = useRef<HTMLSpanElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const running = sessionSource(run, { model: props.model, effort: props.effort }, props.unknown)
  // A waiting change shows its requested values; the running ones stay the base of the sheet's draft.
  const change = pendingChange(run, running)
  const source = change?.source ?? running
  const choices = permissionChoices(run.agent, run.permissionMode)
  const unknown = props.unknown ?? []
  const interactive = editable && run.agent !== "other" && !run.settingsLocked
  const state: ChipState = {
    interactive,
    reason: run.settingsLocked ?? (editable ? undefined : WATCHING),
    change,
  }
  // The agent's menu asks for the sheet: it opens once, then the request is spent.
  useEffect(() => {
    if (!openRequest) return
    if (interactive) {
      setSection("model")
      setOpen(true)
    }
    onOpenHandled?.()
  }, [openRequest, interactive, onOpenHandled])
  return (
    <Popover open={open && interactive} onOpenChange={setOpen}>
      <span className="cv-picks" ref={group}>
        <ModelChip
          run={run}
          name={source.name ?? "Default model"}
          unavailable={unknown.includes("model") && (run.agent !== "antigravity" || !source.model)}
          state={state}
          onChoose={() => setSection("model")}
        />
        {effortKind(run.agent) === "separate" || (run.agent === "antigravity" && source.effort) ? (
          <span className="cv-pick-group">
            <Separator />
            <EffortChip
              effort={source.effort}
              unavailable={unknown.includes("effort")}
              state={state}
              onChoose={() => setSection("effort")}
            />
          </span>
        ) : null}
        {choices.length > 0 ? (
          <span className="cv-pick-group">
            <Separator />
            <PermissionChip
              choice={choices.find((choice) => choice.id === source.perm)}
              text={permissionLabel(run.agent, source.perm, run.permissionMode)}
              state={state}
              onChoose={() => setSection("perm")}
            />
          </span>
        ) : null}
      </span>
      {interactive ? (
        <PopoverContent
          ref={popup}
          initialFocus={() =>
            popup.current?.querySelector<HTMLElement>(`[data-settings-section="${section}"]`) ??
            false
          }
          side="top"
          align="start"
          anchor={group}
          sideOffset={8}
          className="cv-session-settings"
          aria-label="Session settings"
        >
          <SheetBody
            {...props}
            source={running}
            section={section}
            onApplied={() => setOpen(false)}
          />
        </PopoverContent>
      ) : null}
    </Popover>
  )
}
