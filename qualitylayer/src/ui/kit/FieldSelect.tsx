// A field's picker: the kit's select (value, chevron, list that escapes clipping) with a leading icon
// for what it chooses, in place of a browser <select> (DESIGN.md › Shapes: "14px in selects").

import type { ReactNode } from "react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select"
import "./field-select.css"

function OptionWords({ icon, label, hint }: { icon?: ReactNode; label: string; hint?: string }) {
  return (
    <span className="q-field-option">
      {icon}
      <span>
        {label}
        {hint ? <small>{hint}</small> : null}
      </span>
    </span>
  )
}

export function FieldSelect<T extends string>({
  value,
  options,
  onChange,
  label,
  icon,
  id,
  disabled,
  testId,
  title,
}: {
  value: T
  /** An option may lead with its own mark, and carry a short second line that tells it apart. */
  options: readonly { value: T; label: string; icon?: ReactNode; hint?: string }[]
  onChange: (next: T) => void
  /** The accessible name; the visible label sits above the field. */
  label: string
  /** The icon that says what this field chooses. */
  icon?: ReactNode
  id?: string
  disabled?: boolean
  testId?: string
  title?: string
}) {
  return (
    <Select
      value={value}
      items={options.map((option) => ({ value: option.value, label: option.label }))}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onChange(next as T)
      }}
    >
      <SelectTrigger
        id={id}
        aria-label={label}
        className="q-field-pick w-full"
        data-testid={testId}
        title={title}
      >
        {icon}
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start">
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.icon || option.hint ? <OptionWords {...option} /> : option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
