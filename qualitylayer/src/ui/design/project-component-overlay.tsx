// Everything that opens over the page: dialogs, sheets, popovers, hover cards, tooltips and toasts.

import { type ReactNode, useId, useState } from "react"
import { type ComponentPartProps, DesignButton, linked, print } from "./project-component-parts.tsx"

/** The ones that open from their own trigger; the others stand open until they are answered. */
const TRANSIENT = new Set(["Tooltip", "HoverCard", "Popover"])
const OPENS_ON_HOVER = new Set(["Tooltip", "HoverCard"])
const BOX_ROLES = new Map([
  ["Tooltip", "tooltip"],
  ["Toast", "status"],
  ["HoverCard", "group"],
  ["AlertDialog", "alertdialog"],
])

function ActionButton({
  input,
  partKey,
  label,
  variant,
  onAnswer,
}: {
  input: ComponentPartProps
  partKey: "primary" | "secondary"
  label: unknown
  variant?: string
  onAnswer: () => void
}) {
  if (!label) return null
  return (
    <DesignButton
      label={print(label)}
      variant={variant}
      onClick={() => {
        if (input.play) onAnswer()
        input.press(partKey, print(label))
      }}
      link={linked(input, partKey)}
    />
  )
}

function OverlayActions({ input, onAnswer }: { input: ComponentPartProps; onAnswer: () => void }) {
  const { primary, secondary, action, destructive } = input.part.props
  if (!primary && !secondary && !action) return null
  return (
    <div className="ql-pc-row">
      <ActionButton input={input} partKey="secondary" label={secondary} onAnswer={onAnswer} />
      <ActionButton
        input={input}
        partKey="primary"
        label={primary ?? action}
        variant={destructive === true ? "destructive" : "default"}
        onAnswer={onAnswer}
      />
    </div>
  )
}

function DimChip({ dim }: { dim: boolean }) {
  return (
    <span className={`ql-des-chip ${dim ? "pass" : "warn"}`}>
      {dim ? "Dim overlay on" : "Dim overlay off (Rule 2)"}
    </span>
  )
}

/** The starter kit's own ids; only those parts name their dimming on the page. */
const isStarterPart = (id = ""): boolean => id.startsWith("cmp_") && id === id.toLowerCase()

function OverlayContent({
  input,
  titleId,
  dim,
  onAnswer,
}: {
  input: ComponentPartProps
  titleId: string
  dim: boolean
  onAnswer: () => void
}) {
  const { part, children, slots, exporting } = input
  const { props, component } = part
  const type = component?.shadcn ?? ""
  const title = print(props.title)
  const description = print(props.description)
  const shadesPage = !TRANSIENT.has(type) && type !== "Toast"
  return (
    <>
      {title && <strong id={titleId}>{title}</strong>}
      {description && <span className="ql-pc-muted">{description}</span>}
      {shadesPage && isStarterPart(component?.id) && !exporting && <DimChip dim={dim} />}
      {slots.content}
      {children}
      <OverlayActions input={input} onAnswer={onAnswer} />
    </>
  )
}

function OverlayBox({
  type,
  titleId,
  title,
  children,
}: {
  type: string
  titleId: string
  title: string
  children: ReactNode
}) {
  const tooltip = type === "Tooltip"
  return (
    <div
      className={tooltip ? "ql-pc-tooltip" : "ql-des-sheet-box"}
      role={BOX_ROLES.get(type) ?? "dialog"}
      {...(!tooltip && title ? { "aria-labelledby": titleId } : {})}
      id={tooltip ? titleId : undefined}
    >
      {children}
    </div>
  )
}

function OverlayTrigger({
  type,
  label,
  open,
  titleId,
  setOpen,
}: {
  type: string
  label: string
  open: boolean
  titleId: string
  setOpen: (open: boolean) => void
}) {
  const tooltip = type === "Tooltip"
  const opensOnHover = OPENS_ON_HOVER.has(type)
  return (
    <button
      className="q-btn"
      type="button"
      aria-expanded={open}
      aria-describedby={tooltip && open ? titleId : undefined}
      onFocus={opensOnHover ? () => setOpen(true) : undefined}
      onBlur={tooltip ? () => setOpen(false) : undefined}
      onClick={() => setOpen(opensOnHover || !open)}
    >
      {label}
    </button>
  )
}

function overlayShade(type: string, dim: boolean): string {
  if (TRANSIENT.has(type) || type === "Toast") return ""
  return dim ? "ql-des-sheet-dim" : "ql-des-sheet-plain"
}

export function ProjectOverlay(input: ComponentPartProps) {
  const { part, play } = input
  const { props } = part
  const type = part.component?.shadcn ?? ""
  const transient = TRANSIENT.has(type)
  const opensOnHover = OPENS_ON_HOVER.has(type)
  const dim = props.dim !== false
  const titleId = useId()
  const [open, setOpen] = useState(!transient || props.open === true || part.state === "open")
  const [gone, setGone] = useState(false)
  function close() {
    if (transient) setOpen(false)
    else setGone(true)
  }
  if (gone) return null
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: The wrapper handles Escape from its controls and hover on both trigger and card.
    <div
      className={`ql-pc-overlay ${overlayShade(type, dim)}`}
      data-overlay={type}
      data-side={print(props.side, "right")}
      data-sheet-dim={String(dim)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && play) close()
      }}
      onMouseEnter={opensOnHover ? () => setOpen(true) : undefined}
      onMouseLeave={opensOnHover ? () => setOpen(false) : undefined}
    >
      {transient && (
        <OverlayTrigger
          type={type}
          label={print(props.trigger, "Open")}
          open={open}
          titleId={titleId}
          setOpen={setOpen}
        />
      )}
      {open && (
        <OverlayBox type={type} titleId={titleId} title={print(props.title)}>
          {type === "Tooltip" ? (
            print(props.text)
          ) : (
            <OverlayContent
              input={input}
              titleId={titleId}
              dim={dim}
              onAnswer={() => setGone(true)}
            />
          )}
        </OverlayBox>
      )}
    </div>
  )
}
