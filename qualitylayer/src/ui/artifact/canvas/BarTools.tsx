// The second bar's own controls, shared by the canvas, the Screen map and the design viewer.

import type { LucideIcon } from "lucide-react"
import type { ButtonHTMLAttributes, ReactNode } from "react"
import { Hint } from "../../sidebar/Hint.tsx"

export function IconTool({
  label,
  Icon,
  ...button
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; Icon: LucideIcon }) {
  return (
    <Hint label={label}>
      <button type="button" aria-label={label} {...button}>
        <Icon aria-hidden="true" />
      </button>
    </Hint>
  )
}

/** One view of a few, each with its icon; `end` is the figure after its words. */
export function ViewModes<T extends string>({
  label,
  value,
  modes,
  onChange,
}: {
  label: string
  value: T | undefined
  modes: readonly { value: T; label: string; Icon: LucideIcon; end?: ReactNode }[]
  onChange: (value: T) => void
}) {
  return (
    <fieldset className="av-set av-modes" aria-label={label}>
      {modes.map(({ value: mode, label: name, Icon, end }) => (
        <button
          type="button"
          key={mode}
          title={name}
          aria-pressed={value === mode}
          onClick={() => onChange(mode)}
        >
          <Icon aria-hidden="true" />
          <span>{name}</span>
          {end !== undefined ? <small>{end}</small> : null}
        </button>
      ))}
    </fieldset>
  )
}
