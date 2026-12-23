// Two looks of `- **Label:** text`: large figures in a row (`numbers`), and points along a line
// (`timeline`), which stands upright from six points on or where the page is narrow.

import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { type Fact, figureOf } from "./formats.ts"

export function Numbers({ items }: { items: readonly Fact[] }) {
  return (
    <dl className="pg-nums" data-testid="page-numbers">
      {items.map(({ label, text }) => {
        const { value, note } = figureOf(text)
        return (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <InlineMarkdown text={value} />
            </dd>
            {note === "" ? null : (
              <dd className="pg-num-note">
                <InlineMarkdown text={note} />
              </dd>
            )}
          </div>
        )
      })}
    </dl>
  )
}

const POINTS_ACROSS = 5

export function Timeline({ items }: { items: readonly Fact[] }) {
  return (
    <ol className="pg-time" data-upright={items.length > POINTS_ACROSS || undefined}>
      {items.map(({ label, text }) => (
        <li key={label}>
          <b>{label}</b>
          <span>
            <InlineMarkdown text={text} />
          </span>
        </li>
      ))}
    </ol>
  )
}
