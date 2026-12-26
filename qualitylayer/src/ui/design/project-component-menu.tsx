// Dropdown and context menus, and the command list that is always open.

import { type MouseEvent, useState } from "react"
import { Input } from "../components/ui/input.tsx"
import {
  type ComponentPartProps,
  DesignButton,
  linked,
  listOf,
  positioned,
  print,
} from "./project-component-parts.tsx"

function MenuList({
  input,
  heading,
  query,
  onChoose,
}: {
  input: ComponentPartProps
  heading: string
  query: string
  onChoose: () => void
}) {
  const { part, press } = input
  const { props } = part
  const options = listOf(props.items)
  const icons = print(props.icons)
    .split(",")
    .map((icon) => icon.trim())
  const destructiveAt = props.destructive === true ? options.length - 1 : -1
  const shown = positioned(options, "menu").filter(({ item }) =>
    item.toLowerCase().includes(query.toLowerCase()),
  )
  return (
    <div className="ql-pc-menu-list">
      {heading && <small>{heading}</small>}
      {shown.map(({ item, index, key }) =>
        item === "-" ? (
          <hr key={key} />
        ) : (
          <DesignButton
            key={key}
            label={item}
            icon={icons[index]}
            variant={index === destructiveAt ? "destructive" : "ghost"}
            onClick={() => {
              onChoose()
              press(`items:${index}`, item)
            }}
            link={linked(input, `items:${index}`)}
          />
        ),
      )}
    </div>
  )
}

export function ProjectMenu(input: ComponentPartProps) {
  const { part, play } = input
  const { props, component } = part
  const context = component?.shadcn === "ContextMenu"
  const command = component?.shadcn === "Command"
  const [open, setOpen] = useState(props.open === true || part.state === "open")
  const [query, setQuery] = useState("")
  function openAtPointer(event: MouseEvent) {
    if (!play) return
    event.preventDefault()
    setOpen(true)
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape handles bubbled events from the contained controls.
    <div
      className={`ql-pc-menu ${context ? "ql-pc-context" : ""}`}
      onContextMenu={context ? openAtPointer : undefined}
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
        <MenuList
          input={input}
          heading={command ? print(props.group) : ""}
          query={query}
          onChoose={() => {
            if (!command) setOpen(false)
          }}
        />
      )}
    </div>
  )
}
