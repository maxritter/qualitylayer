// A segmented control: one choice of a few, as a radio group drawn as joined buttons.

import { cn } from "cn"
import type { ReactNode } from "react"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"

const SIZES = {
  /** The settings and feedback rows. */
  default: {
    group: "gap-[3px] rounded-lg border border-border bg-sunken p-[3px]",
    item: "h-8 gap-1.5 text-[13px] data-checked:bg-surface-3",
  },
  /** A compact row on a card: the Implement start's agents. */
  md: {
    group: "gap-0.5 rounded-lg border border-border bg-background p-0.5",
    item: "h-[26px] gap-1.5 text-[13px] data-checked:bg-secondary data-checked:shadow-[inset_0_0_0_1px_var(--ql-border)]",
  },
  /** The smallest: the effort and the Adjust rows. */
  sm: {
    group: "gap-0.5 rounded-lg border border-border bg-background p-0.5",
    item: "h-6 gap-1.5 text-[12.5px] data-checked:bg-secondary data-checked:shadow-[inset_0_0_0_1px_var(--ql-border)]",
  },
} as const

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size = "default",
  iconOnly = false,
}: {
  value: T
  options: {
    id: T
    label: string
    note?: string
    /** Every segment leads with an icon from DESIGN.md's meaning map. */
    icon: ReactNode
    disabled?: boolean
    /** A sentence kept in the option's tooltip, for a choice whose words need no more on screen. */
    hint?: string
  }[]
  onChange: (v: T) => void
  label: string
  size?: keyof typeof SIZES
  /** Every option shows its icon alone; its label is its accessible name and tooltip. */
  iconOnly?: boolean
}) {
  const look = SIZES[size]
  return (
    <RadioGroup
      data-slot="segmented"
      value={value}
      onValueChange={(next) => onChange(next)}
      aria-label={label}
      className={cn(
        "relative flex w-fit flex-row flex-wrap items-center justify-self-start",
        look.group,
      )}
    >
      {options.map((o) => (
        <RadioGroupItem
          key={o.id}
          data-slot="segmented-item"
          value={o.id}
          // A note ("recommended") is a hint beside the name, not part of it.
          aria-label={o.note !== undefined || iconOnly ? o.label : undefined}
          title={o.hint ?? (iconOnly ? o.label : undefined)}
          disabled={o.disabled}
          className={cn(
            "inline-flex min-w-8 shrink-0 items-center justify-center rounded-none bg-transparent px-2 font-medium whitespace-nowrap text-muted-foreground transition-all outline-none first-of-type:rounded-l-lg last-of-type:rounded-r-lg hover:bg-muted hover:text-foreground focus:z-10 focus-visible:z-10 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-checked:text-foreground [&_svg]:pointer-events-none [&_svg]:size-[13px] [&_svg]:shrink-0",
            look.item,
          )}
        >
          {o.icon}
          {iconOnly ? null : o.label}
          {o.note !== undefined && !iconOnly ? (
            <small className="text-[11px] font-normal text-dim">{o.note}</small>
          ) : null}
        </RadioGroupItem>
      ))}
    </RadioGroup>
  )
}
