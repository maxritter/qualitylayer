// "What is it for?": two or three choices, each with its icon and what comes of it.

import { HistoryIcon, ListChecksIcon, type LucideIcon, NetworkIcon, ShapesIcon } from "lucide-react"
import { useId } from "react"
import type { Purpose, PurposeOption } from "./purpose.ts"

const ICONS: Record<Purpose, LucideIcon> = {
  update: HistoryIcon,
  start: ListChecksIcon,
  keep: ShapesIcon,
}

export function PurposeChoice({
  options,
  plan,
  value,
  disabled,
  onChange,
}: {
  options: readonly PurposeOption[]
  /** A start from a plan carries the plan's own icon. */
  plan: boolean
  value: Purpose
  disabled: boolean
  onChange: (purpose: Purpose) => void
}) {
  const name = useId()
  return (
    <fieldset className="os-purpose" data-count={options.length} disabled={disabled}>
      <legend>What is it for?</legend>
      {options.map(({ id, title, text }) => {
        const Icon = plan && id === "start" ? NetworkIcon : ICONS[id]
        return (
          <label key={id} className="os-choice" data-on={value === id || undefined}>
            <input
              type="radio"
              className="os-choice-radio"
              name={name}
              value={id}
              checked={value === id}
              onChange={() => onChange(id)}
            />
            <b className="os-choice-title">
              <Icon className="os-choice-icon" aria-hidden="true" />
              {title}
            </b>
            <span className="os-choice-text" title={text}>
              {text}
            </span>
          </label>
        )
      })}
    </fieldset>
  )
}
