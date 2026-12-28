// The headings of the build's page: an icon first, then the name and a count. `IconPart` is a titled
// part, `IconFold` a closed row that opens to its content.

import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Disclosure } from "../../kit/Fold.tsx"
import { sectionId } from "../../step-page/sections.ts"

type HeadProps = {
  title: string
  icon: LucideIcon
  count?: ReactNode
  children: ReactNode
}

export function IconPart({
  title,
  icon: Icon,
  count,
  action,
  children,
}: HeadProps & { action?: ReactNode }) {
  return (
    <section className="bd-part" aria-label={title} data-testid="step-part">
      <h2 id={`${sectionId(title)}-h`} tabIndex={-1} className="ol-ph">
        <Icon className="size-3.5" aria-hidden="true" />
        <span>{title}</span>
        {count ? <span className="bd-n">{count}</span> : null}
        {action ? <span className="ib-part-action">{action}</span> : null}
      </h2>
      {children}
    </section>
  )
}

export function IconFold({ title, icon: Icon, count, children }: HeadProps) {
  return (
    <Disclosure
      className="bd-fold"
      data-testid="step-fold"
      data-fold={title}
      chevronClassName="bd-chev size-3.5"
      summaryProps={{ id: sectionId(title), tabIndex: -1 }}
      head={
        <>
          <Icon className="size-3.5 ol-fold-icon" aria-hidden="true" />
          <b>{title}</b>
          {count ? <span className="bd-n">{count}</span> : null}
        </>
      }
    >
      <div className="bd-fb">{children}</div>
    </Disclosure>
  )
}
