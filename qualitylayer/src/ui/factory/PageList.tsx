// The sections of a stage's page, in their order.
import { Fragment } from "react"
import type { OutlineSection, PageSurface } from "../../core/factory/page-outline.ts"
import { sectionTitle } from "./standard-pages.ts"

export function PageList({
  sections,
  surface,
}: {
  sections: OutlineSection[]
  surface: PageSurface
}) {
  return (
    <ol className="fac-pgs">
      {sections.map(({ title, group, onlyIf, leaveOut, hint, line }, at) => (
        <Fragment key={`${title}:${line}`}>
          {group && sections[at - 1]?.group !== group && (
            <li className="fac-pgs-group">{group.title}</li>
          )}
          <li className="fac-pgs-row">
            <span className="fac-pgs-name" title={hint}>
              {sectionTitle(title, surface)}
            </span>
            {leaveOut && <span className="fac-pgs-if">left out</span>}
            {onlyIf && (
              <span className="fac-pgs-if" title={onlyIf}>
                only if {onlyIf}
              </span>
            )}
          </li>
        </Fragment>
      ))}
    </ol>
  )
}
