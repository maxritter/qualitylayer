import { useId, useState } from "react"
import { Input } from "../components/ui/input.tsx"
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

export function ProjectNavigation(input: ComponentPartProps) {
  const { part, play, children, slots, press } = input
  const { component, props } = part
  const kind = component?.shadcn
  const tabs = kind === "Tabs"
  const sidebar = kind === "Sidebar"
  const items = listOf(props.tabs ?? props.menus ?? props.items)
  const icons = Array.isArray(props.icons)
    ? listOf(props.icons)
    : print(props.icons)
        .split(",")
        .map((icon) => icon.trim())
  const [active, setActive] = useState(print(props.active, items[0]))
  const vertical = sidebar || props.orientation === "vertical"
  const controls = (
    <div
      className={vertical ? "ql-pc-column" : "ql-pc-row"}
      role={tabs ? "tablist" : "group"}
      {...(tabs ? { "aria-label": component?.name } : {})}
    >
      {items.map((item, index) => {
        const partKey = `items:${index}`
        const selected = item === active
        return (
          <button
            key={partKey}
            type="button"
            className={`q-btn sm ${selected ? "secondary" : "ghost"} ${linked(input, partKey) ? "ql-des-hotspot" : ""}`}
            role={tabs ? "tab" : undefined}
            {...(tabs ? { "aria-selected": selected } : {})}
            aria-current={!tabs && selected ? "page" : undefined}
            onKeyDown={(event) => {
              if (!tabs || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
              event.preventDefault()
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? items.length - 1
                    : (index + (event.key === "ArrowRight" ? 1 : -1) + items.length) % items.length
              event.currentTarget.parentElement
                ?.querySelectorAll<HTMLButtonElement>("button")
                [next]?.focus()
              if (play) setActive(items[next] ?? "")
            }}
            onClick={() => {
              if (play) setActive(item)
              press(partKey, item)
            }}
          >
            {icons[index] ? <DesignButtonIcon name={icons[index]} /> : null}
            {item}
          </button>
        )
      })}
    </div>
  )
  if (tabs)
    return (
      <>
        {controls}
        <div role="tabpanel">{slots.content ?? children}</div>
      </>
    )
  return (
    <nav
      aria-label={print(props.title, component?.name)}
      className={sidebar ? "ql-pc-sidebar" : undefined}
    >
      {sidebar && (
        <>
          <strong>{print(props.title)}</strong>
          {props.group ? <small>{print(props.group)}</small> : null}
        </>
      )}
      {controls}
      {children}
      {slots.footer}
    </nav>
  )
}

import { DesignIcon as DesignButtonIcon } from "./project-component-parts.tsx"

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

export function ProjectMenu(input: ComponentPartProps) {
  const { part, play, press } = input
  const { props, component } = part
  const context = component?.shadcn === "ContextMenu"
  const command = component?.shadcn === "Command"
  const [open, setOpen] = useState(props.open === true || part.state === "open")
  const [query, setQuery] = useState("")
  const options = listOf(props.items)
  const icons = print(props.icons)
    .split(",")
    .map((icon) => icon.trim())
  const heading = command ? print(props.group) : ""
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape handles bubbled events from the contained controls.
    <div
      className={`ql-pc-menu ${context ? "ql-pc-context" : ""}`}
      onContextMenu={
        context
          ? (event) => {
              if (play) {
                event.preventDefault()
                setOpen(true)
              }
            }
          : undefined
      }
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false)
      }}
    >
      {command ? (
        <Input
          aria-label={print(props.placeholder)}
          placeholder={print(props.placeholder)}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : (
        <button type="button" className="q-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {print(props.trigger ?? props.area, "Menu")}
        </button>
      )}
      {(command || open) && (
        <div className="ql-pc-menu-list">
          {heading && <small>{heading}</small>}
          {positioned(options, "menu").map(({ item, index: i, key }) => {
            if (query && !item.toLowerCase().includes(query.toLowerCase())) return null
            return item === "-" ? (
              <hr key={key} />
            ) : (
              <DesignButton
                key={key}
                label={item}
                icon={icons[i]}
                variant={
                  props.destructive === true && i === options.length - 1 ? "destructive" : "ghost"
                }
                onClick={() => {
                  if (!command) setOpen(false)
                  press(`items:${i}`, item)
                }}
                link={linked(input, `items:${i}`)}
              />
            )
          })}
        </div>
      )}
    </div>
  )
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
