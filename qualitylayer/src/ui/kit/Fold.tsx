// A fold: the bold name, the count, one plain line of what is inside, and a chevron. Nothing
// important hides in a fold that has no count, so a count is required unless the caller says the
// fold is plain.
//
// `Disclosure` is the App's one native disclosure: a chevron aligned to the label, an optional count,
// and the browser's own ▶ marker hidden (globals.css). It is the only file that draws a `<summary>`;
// tests/ui/disclosure.test.ts refuses one anywhere else that is not on its reviewed list.

import { cn } from "cn"
import { ChevronRightIcon } from "lucide-react"
import { type DetailsHTMLAttributes, type HTMLAttributes, type ReactNode, useState } from "react"

type DisclosureProps = Omit<DetailsHTMLAttributes<HTMLDetailsElement>, "children"> & {
  /** What the summary row says after the chevron: a label, or the row's own parts. */
  head: ReactNode
  /** A muted figure after the label ("4", "3 paths"); left out when empty. */
  count?: ReactNode
  /** What the count counts ("3 snapshots"): its tooltip and its name for a screen reader. */
  countLabel?: string
  /** The summary's own attributes: an id a jump lands on, a test id, a class for its layout. */
  summaryProps?: HTMLAttributes<HTMLElement> & { [data: `data-${string}`]: string | undefined }
  /** A fold with its own chevron rule passes its class; the default one turns when the fold opens. */
  chevronClassName?: string
  children?: ReactNode
}

export function Disclosure({
  head,
  count,
  countLabel,
  summaryProps,
  chevronClassName,
  className,
  children,
  ...details
}: DisclosureProps) {
  const { className: summaryClass, ...summary } = summaryProps ?? {}
  return (
    <details className={cn("q-disc", className)} {...details}>
      <summary className={cn("q-disc-sum", summaryClass)} {...summary}>
        <ChevronRightIcon
          className={chevronClassName ?? "q-disc-chev size-3.5"}
          aria-hidden="true"
        />
        {head}
        {count !== undefined && count !== null && count !== "" ? (
          <span
            className="q-disc-n"
            {...(countLabel !== undefined ? { title: countLabel, "aria-label": countLabel } : {})}
          >
            {count}
          </span>
        ) : null}
      </summary>
      {children}
    </details>
  )
}

type Props = {
  name: string
  line: string
  children?: ReactNode
} & ({ count: number; plain?: false } | { plain: true; count?: undefined })

export function Fold({ name, count, plain, line, children }: Props) {
  const [open, setOpen] = useState(false)
  return (
    <section className="q-fold" data-testid="fold">
      <button type="button" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
        <b>{name}</b>
        {plain === true ? null : <span className="count">{count}</span>}
        <span className="line">{line}</span>
        <span className="q-chev" aria-hidden="true" />
      </button>
      {open && children !== undefined ? <div className="inside">{children}</div> : null}
    </section>
  )
}
