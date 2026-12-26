import { useId, useState } from "react"
import {
  type ComponentPartProps,
  DesignButton,
  linked,
  listOf,
  numberOf,
  positioned,
  print,
  sequence,
} from "./project-component-parts.tsx"

export function ProjectTable(input: ComponentPartProps) {
  const { part, press } = input
  const { props, state } = part
  const columns = listOf(props.columns)
  const data = Array.isArray(props.data)
    ? props.data
    : print(props.data).split(/\r?\n/).filter(Boolean)
  const rows = data.length
    ? data.map((row) =>
        Array.isArray(row)
          ? row.map((field) => print(field))
          : print(row)
              .split("|")
              .map((field) => field.trim()),
      )
    : Array.from({ length: numberOf(props.rows, 3, 0, 100) }, () => [])
  const loading = state === "loading"
  return (
    <div className="ql-pc-table-scroll">
      <table className="ql-pc-table" aria-busy={loading || undefined}>
        <thead>
          <tr>
            {positioned(columns, "column").map(({ item: column, key }) => (
              <th scope="col" key={key}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {state === "empty" || !rows.length ? (
            <tr>
              <td colSpan={Math.max(columns.length, 1)}>No results</td>
            </tr>
          ) : (
            rows.map((row, i) => {
              const key = `data:${i}`
              return (
                <tr key={key}>
                  {positioned(columns, key).map(({ index: col, key: cellKey }) => (
                    <td key={cellKey}>
                      {loading || !row.length ? (
                        <span className="ql-des-bar-line" />
                      ) : col === 0 && linked(input, key) ? (
                        <button
                          type="button"
                          className="ql-pc-text-button ql-des-hotspot"
                          onClick={() => press(key, row[col])}
                        >
                          {row[col]}
                        </button>
                      ) : (
                        row[col]
                      )}
                    </td>
                  ))}
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </div>
  )
}

export function ProjectAccordion({ part, children, slots }: ComponentPartProps) {
  const { props, component } = part
  const id = useId()
  const items = component?.shadcn === "Collapsible" ? [print(props.title)] : listOf(props.items)
  return positioned(items, "accordion").map(({ item, key }) => (
    <details
      className="ql-pc-details"
      key={key}
      name={id}
      open={props.open === item || props.open === true}
    >
      <summary>{item}</summary>
      <div>
        {print(props.content)}
        {slots.content}
        {children}
      </div>
    </details>
  ))
}

export function ProjectPages(input: ComponentPartProps) {
  const { part, play, press } = input
  const { props, component } = part
  const carousel = component?.shadcn === "Carousel"
  const total = Math.round(numberOf(props.pages ?? props.slides, 3, 1, 100))
  const [page, setPage] = useState(numberOf(props.page ?? props.active, 1, 1, total))
  function go(next: number) {
    if (play) setPage(next)
    press(`items:${next - 1}`, String(next))
  }
  return (
    <nav className="ql-pc-pages" aria-label={carousel ? "Carousel" : "Pagination"}>
      {carousel && (
        <div className="ql-pc-carousel" aria-live="polite">
          Slide {page} of {total}
        </div>
      )}
      <div className="ql-pc-row">
        <DesignButton
          label="Previous"
          icon="arrow-left"
          disabled={page === 1}
          onClick={() => go(page - 1)}
        />
        {!carousel &&
          sequence(total).map((pageNumber) => (
            <DesignButton
              key={pageNumber}
              label={String(pageNumber)}
              selected={page === pageNumber}
              variant={page === pageNumber ? "secondary" : "ghost"}
              onClick={() => go(pageNumber)}
            />
          ))}
        <DesignButton
          label="Next"
          icon="arrow-right"
          disabled={page === total}
          onClick={() => go(page + 1)}
        />
      </div>
    </nav>
  )
}
