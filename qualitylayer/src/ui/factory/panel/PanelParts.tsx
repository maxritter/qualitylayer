// The one row every setting is: its name on the left, its value on the right, and under it only what differs.
import { ChevronDownIcon, RotateCcwIcon, TriangleAlertIcon } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import { Button } from "../../components/ui/button.tsx"
import { InfoHint } from "../../kit/InfoHint.tsx"

export function Row({
  icon,
  name,
  hint,
  extra,
  under,
  id,
  yaml,
  children,
}: {
  icon: ReactNode
  name: string
  hint?: string | undefined
  /** Beside the name, e.g. how many scans run. */
  extra?: ReactNode
  /** Below the row: what differs, what was refused. */
  under?: ReactNode
  /** The parameter the row sets. */
  id?: string
  /** The key that says the same in the factory's file. */
  yaml?: string | undefined
  children?: ReactNode
}) {
  return (
    <div className="fac-pan-row" data-param-id={id}>
      <span className="fac-pan-name">
        {icon}
        <span>{name}</span>
        {yaml ? <code className="fac-pan-key">{yaml}</code> : null}
        {hint ? <InfoHint text={hint} label={name} /> : null}
        {extra}
      </span>
      <span className="fac-pan-value">{children}</span>
      {under}
    </div>
  )
}

export const Words = ({ children, title }: { children: ReactNode; title?: string }) => (
  <span className="fac-pan-words" title={title}>
    {children}
  </span>
)

export const Note = ({ children }: { children: ReactNode }) => (
  <span className="fac-pan-under" data-quiet="true">
    {children}
  </span>
)

/** What it was before, and the way back to it; without one while an agent's draft holds the values. */
export const Differs = ({
  words,
  name,
  onReset,
}: {
  words: string
  /** The row, for a screen reader: every row's button says Reset. */
  name: string
  onReset?: (() => void) | undefined
}) => (
  <span className="fac-pan-under">
    <i aria-hidden="true" />
    <span>{words}</span>
    {onReset ? (
      <Button size="xs" variant="ghost" aria-label={`Reset ${name}`} onClick={onReset}>
        <RotateCcwIcon aria-hidden="true" />
        Reset
      </Button>
    ) : null}
  </span>
)

export const Refused = ({ words, onRetry }: { words: string; onRetry: () => void }) => (
  <span className="fac-pan-under" role="alert" data-tone="bad">
    <TriangleAlertIcon size={13} aria-hidden="true" />
    <span>Not saved. {words}</span>
    <Button size="xs" variant="outline" onClick={onRetry}>
      Try again
    </Button>
  </span>
)

/** A list behind its row: closed, the row already names what is in it. */
export function FoldRow({
  icon,
  name,
  value,
  mark = false,
  changed = false,
  children,
}: {
  icon: ReactNode
  name: string
  value: ReactNode
  /** The person is needed inside: it starts open. */
  mark?: boolean
  /** Holds an edit that is not saved yet. */
  changed?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(mark)
  const id = useId()
  return (
    <div className="fac-pan-fold" data-open={open}>
      <button
        type="button"
        className="fac-pan-link"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="fac-pan-name">
          {icon}
          <span>{name}</span>
          {changed ? <i className="fac-pan-dot" title="Not saved yet" /> : null}
        </span>
        <span className="fac-pan-words" data-mark={mark}>
          {value}
        </span>
        <ChevronDownIcon size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div className="fac-pan-inside" id={id}>
          {children}
        </div>
      ) : null}
    </div>
  )
}
