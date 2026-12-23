import { useId, useState } from "react"
import {
  type ComponentPartProps,
  DesignButton,
  DesignIcon,
  isDisabled,
  linked,
  numberOf,
  print,
  sequence,
} from "./project-component-parts.tsx"

export function ProjectOverlay(input: ComponentPartProps) {
  const { part, play, children, slots, press, exporting } = input
  const { props, component } = part
  const type = component?.shadcn
  const tooltip = type === "Tooltip"
  const hover = type === "HoverCard"
  const transient = tooltip || hover || type === "Popover"
  const toast = type === "Toast"
  const legacy = component?.id.startsWith("cmp_") && component.id === component.id.toLowerCase()
  const dim = props.dim !== false
  const titleId = useId()
  const [open, setOpen] = useState(!transient || props.open === true || part.state === "open")
  const [gone, setGone] = useState(false)
  const title = print(props.title)
  const description = print(props.description)
  const dimChip = !transient && !toast && legacy && !exporting
  const actions = Boolean(props.primary || props.secondary || props.action)
  if (gone) return null
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: The wrapper handles Escape from its controls and hover on both trigger and card.
    <div
      className={`ql-pc-overlay ${transient || toast ? "" : dim ? "ql-des-sheet-dim" : "ql-des-sheet-plain"}`}
      data-overlay={type}
      data-side={print(props.side, "right")}
      data-sheet-dim={String(dim)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && play) {
          if (transient) setOpen(false)
          else setGone(true)
        }
      }}
      onMouseEnter={hover || tooltip ? () => setOpen(true) : undefined}
      onMouseLeave={hover || tooltip ? () => setOpen(false) : undefined}
    >
      {transient && (
        <button
          className="q-btn"
          type="button"
          aria-expanded={open}
          aria-describedby={tooltip && open ? titleId : undefined}
          onFocus={hover || tooltip ? () => setOpen(true) : undefined}
          onBlur={tooltip ? () => setOpen(false) : undefined}
          onClick={() => setOpen(hover || tooltip ? true : !open)}
        >
          {print(props.trigger, "Open")}
        </button>
      )}
      {open && (
        <div
          className={tooltip ? "ql-pc-tooltip" : "ql-des-sheet-box"}
          role={
            tooltip
              ? "tooltip"
              : toast
                ? "status"
                : hover
                  ? "group"
                  : type === "AlertDialog"
                    ? "alertdialog"
                    : "dialog"
          }
          {...(!tooltip && title ? { "aria-labelledby": titleId } : {})}
          id={tooltip ? titleId : undefined}
        >
          {tooltip ? (
            print(props.text)
          ) : (
            <>
              {title && <strong id={titleId}>{title}</strong>}
              {description && <span className="ql-pc-muted">{description}</span>}
              {dimChip && (
                <span className={`ql-des-chip ${dim ? "pass" : "warn"}`}>
                  {dim ? "Dim overlay on" : "Dim overlay off (Rule 2)"}
                </span>
              )}
              {slots.content}
              {children}
              {actions && (
                <div className="ql-pc-row">
                  {Boolean(props.secondary) && (
                    <DesignButton
                      label={print(props.secondary)}
                      onClick={() => {
                        if (play) setGone(true)
                        press("secondary", print(props.secondary))
                      }}
                      link={linked(input, "secondary")}
                    />
                  )}
                  {Boolean(props.primary ?? props.action) && (
                    <DesignButton
                      label={print(props.primary ?? props.action)}
                      variant={props.destructive === true ? "destructive" : "default"}
                      onClick={() => {
                        if (play) setGone(true)
                        press("primary", print(props.primary ?? props.action))
                      }}
                      link={linked(input, "primary")}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function ProjectCalendar({ part, play }: ComponentPartProps) {
  const { props, component, state } = part
  const picker = component?.shadcn === "DatePicker"
  const [open, setOpen] = useState(!picker || state === "open" || props.open === true)
  const authored = print(props.value)
  const [selection, select] = useState(authored)
  const parsed = Date.parse(`1 ${print(props.month, "November 2026")}`)
  const [month, setMonth] = useState(
    Number.isFinite(parsed) ? new Date(parsed) : new Date(2026, 10, 1),
  )
  const active = numberOf(props.selected, 0, 0, 31)
  const monthLabel = new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(month)
  const offset = (month.getDay() + 6) % 7
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const move = (delta: number) =>
    setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1))
  const disabled = isDisabled(part)
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape from calendar controls closes its picker.
    <div
      className="ql-pc-fields"
      onKeyDown={(event) => {
        if (picker && event.key === "Escape") setOpen(false)
      }}
    >
      {!!props.label && <span>{print(props.label)}</span>}
      {picker && (
        <button
          type="button"
          className="q-btn"
          disabled={disabled}
          aria-expanded={open}
          aria-invalid={state === "error" || undefined}
          onClick={() => setOpen(!open)}
        >
          <DesignIcon name="calendar" />
          {selection || print(props.placeholder, "Pick a date")}
        </button>
      )}
      {open && (
        <div className="ql-pc-calendar">
          <div className="ql-pc-calendar-header">
            <DesignButton
              label="Previous month"
              onClick={() => move(-1)}
              disabled={!play || disabled}
            />
            <strong aria-live="polite">{monthLabel}</strong>
            <DesignButton label="Next month" onClick={() => move(1)} disabled={!play || disabled} />
          </div>
          <div className="ql-pc-calendar-days">
            {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((day) => (
              <span key={day}>{day}</span>
            ))}
            {sequence(offset).map((gap) => (
              <span key={`gap-${gap}`} />
            ))}
            {Array.from({ length: days }, (_, i) => {
              const day = i + 1
              const label = `${day} ${monthLabel}`
              return (
                <button
                  key={day}
                  type="button"
                  className="q-btn ghost sm"
                  aria-label={label}
                  aria-pressed={
                    selection ? selection === label : day === active && month.getTime() === parsed
                  }
                  disabled={!play || disabled}
                  onClick={() => {
                    select(label)
                    if (picker) setOpen(false)
                  }}
                >
                  {day}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
