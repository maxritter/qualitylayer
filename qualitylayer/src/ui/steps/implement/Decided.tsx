// What a person reads under the steps: what the agents decided while building, one row each with its
// kind and whether it changes what was approved, and the limits they could not remove. Nothing here
// waits for the person.

import { CheckIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Disclosure } from "../../kit/Fold.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import type { DecisionRow, LimitRow } from "./decisions.ts"

function Row({ row, n, children }: { row: DecisionRow; n: number; children?: ReactNode }) {
  const { headline, kind, approved } = row
  const head = (
    <>
      <span className="bd-lead">
        <span className="dsc-no">{n}</span>
      </span>
      <span className="bd-title dsc-head">
        <b>
          <InlineMarkdown text={headline} />
        </b>
        <span className="ib-tags">
          <span className="ib-kind">{kind}</span>
          <span className={`ib-ok ${approved.tone}`}>
            {approved.tone === "changes" ? null : (
              <CheckIcon className="size-3.5" aria-hidden="true" />
            )}
            {approved.words}
          </span>
        </span>
      </span>
    </>
  )
  if (!children) return <div className="bd-row">{head}</div>
  return (
    <Disclosure className="bd-row" chevronClassName="dsc-chev size-3.5" head={head}>
      <div className="ib-more" data-testid="decision-detail">
        {children}
      </div>
    </Disclosure>
  )
}

export function DecisionRows({ rows }: { rows: readonly DecisionRow[] }) {
  return (
    <div className="dsc-rows" data-testid="decisions">
      {rows.map((row, at) => (
        <Row key={row.key} row={row} n={at + 1}>
          {row.detail === "" && row.replaced.length === 0 ? null : (
            <>
              {row.detail === "" ? null : (
                <p>
                  <InlineMarkdown text={row.detail} />
                </p>
              )}
              {row.replaced.map((earlier) => (
                <p key={earlier} className="ib-replaced">
                  Replaced · <InlineMarkdown text={earlier} />
                </p>
              ))}
            </>
          )}
        </Row>
      ))}
    </div>
  )
}

export function LimitRows({ rows }: { rows: readonly LimitRow[] }) {
  return (
    <ul className="bd-bul">
      {rows.map(({ key, card, text }) => (
        <li key={key}>
          <InlineMarkdown text={card === null ? text : `**${card}.** ${text}`} />
        </li>
      ))}
    </ul>
  )
}
