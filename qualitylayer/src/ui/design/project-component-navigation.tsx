// Tabs, menubar, navigation menu and sidebar: one row or column of items, one of them active.

import { type KeyboardEvent, type ReactNode, useState } from "react"
import {
  type ComponentPartProps,
  DesignIcon,
  linked,
  listOf,
  positioned,
  print,
} from "./project-component-parts.tsx"

function iconNames(icons: unknown): string[] {
  if (Array.isArray(icons)) return listOf(icons)
  // An empty place between two commas is an item without an icon.
  return print(icons)
    .split(",")
    .map((icon) => icon.trim())
}

/** The item a tab list moves to on this key; undefined when the key does not move it. */
function nextTab(key: string, index: number, count: number): number | undefined {
  const moves = new Map([
    ["Home", 0],
    ["End", count - 1],
    ["ArrowRight", (index + 1) % count],
    ["ArrowLeft", (index - 1 + count) % count],
  ])
  return moves.get(key)
}

type ItemProps = {
  label: string
  icon?: string
  tab: boolean
  selected: boolean
  hotspot: boolean
  onChoose: () => void
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void
}

function NavigationItem({ label, icon, tab, selected, hotspot, onChoose, onKeyDown }: ItemProps) {
  return (
    <button
      type="button"
      className={`q-btn sm ${selected ? "secondary" : "ghost"} ${hotspot ? "ql-des-hotspot" : ""}`}
      {...(tab
        ? { role: "tab", "aria-selected": selected }
        : { "aria-current": selected ? "page" : undefined })}
      onKeyDown={onKeyDown}
      onClick={onChoose}
    >
      {icon ? <DesignIcon name={icon} /> : null}
      {label}
    </button>
  )
}

function NavigationItems({
  input,
  tabs,
  vertical,
}: {
  input: ComponentPartProps
  tabs: boolean
  vertical: boolean
}) {
  const { part, play, press } = input
  const { component, props } = part
  const items = listOf(props.tabs ?? props.menus ?? props.items)
  const icons = iconNames(props.icons)
  const [active, setActive] = useState(print(props.active, items[0]))
  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = nextTab(event.key, index, items.length)
    if (next === undefined) return
    event.preventDefault()
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus()
    if (play) setActive(items[next] ?? "")
  }
  return (
    <div
      className={vertical ? "ql-pc-column" : "ql-pc-row"}
      role={tabs ? "tablist" : "group"}
      {...(tabs ? { "aria-label": component?.name } : {})}
    >
      {positioned(items, "items").map(({ item, index, key }) => (
        <NavigationItem
          key={key}
          label={item}
          icon={icons[index]}
          tab={tabs}
          selected={item === active}
          hotspot={linked(input, key)}
          onKeyDown={tabs ? (event) => moveTab(event, index) : undefined}
          onChoose={() => {
            if (play) setActive(item)
            press(key, item)
          }}
        />
      ))}
    </div>
  )
}

function SidebarHead({ title, group }: { title: unknown; group: unknown }): ReactNode {
  return (
    <>
      <strong>{print(title)}</strong>
      {group ? <small>{print(group)}</small> : null}
    </>
  )
}

export function ProjectNavigation(input: ComponentPartProps) {
  const { part, children, slots } = input
  const { component, props } = part
  const tabs = component?.shadcn === "Tabs"
  const sidebar = component?.shadcn === "Sidebar"
  const vertical = sidebar || props.orientation === "vertical"
  const items = <NavigationItems input={input} tabs={tabs} vertical={vertical} />
  if (tabs)
    return (
      <>
        {items}
        <div role="tabpanel">{slots.content ?? children}</div>
      </>
    )
  return (
    <nav
      aria-label={print(props.title, component?.name)}
      className={sidebar ? "ql-pc-sidebar" : undefined}
    >
      {sidebar && <SidebarHead title={props.title} group={props.group} />}
      {items}
      {children}
      {slots.footer}
    </nav>
  )
}
