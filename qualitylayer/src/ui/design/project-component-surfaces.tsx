import { useState } from "react"
import {
  type ComponentPartProps,
  DesignButton,
  DesignIcon,
  isDisabled,
  numberOf,
  print,
  sequence,
} from "./project-component-parts.tsx"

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
