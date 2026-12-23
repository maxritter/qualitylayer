// Lists side by side under their names (`columns: In, Out`): one frame with a hairline between the
// columns, one column under 600 px of the page's width. In and Out keep Scope's marks.

import { CircleCheckIcon, CircleMinusIcon } from "lucide-react"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import type { ListColumn } from "./formats.ts"

function ColumnMark({ name }: { name: string }) {
  if (/^in(?: scope)?$/i.test(name))
    return <CircleCheckIcon className="size-3.5" aria-hidden="true" />
  if (/^out(?: of scope)?$/i.test(name))
    return <CircleMinusIcon className="size-3.5" aria-hidden="true" />
  return null
}

export function ListColumns({ columns }: { columns: readonly ListColumn[] }) {
  return (
    <div className="pg-cols" data-testid="list-columns">
      {columns.map((column) => (
        <section key={column.name} className="pg-col" aria-label={column.name}>
          <h3>
            <ColumnMark name={column.name} />
            {column.name}
          </h3>
          <ul>
            {column.items.map((item) => (
              <li key={item}>
                <InlineMarkdown text={item} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
