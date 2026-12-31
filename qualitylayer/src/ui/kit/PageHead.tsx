// The header every top-level page shares (DESIGN.md › Page header). One 56 px row: the title, what it
// is scoped to and any page status on the left; search, quiet actions and the one filled action on the
// right. A page with views has a second 42 px row with their tabs. Under it scrolls the page, on the
// same 24 px gutter.

import { LayoutGridIcon, type LucideIcon, SearchIcon, SearchXIcon, XIcon } from "lucide-react"
import type { ReactNode, Ref } from "react"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import { projectFacts } from "../sidebar/project-model.ts"
import { FieldSelect } from "./FieldSelect.tsx"
import "./page-head.css"

export function PageHead({
  title,
  back,
  lead,
  search,
  actions,
  tabs,
  className = "",
}: {
  title: string
  /** The way back to the list this page belongs to. */
  back?: ReactNode
  /** Beside the title: its count, its scope and the page's status. */
  lead?: ReactNode
  search?: ReactNode
  /** Quiet actions first, the filled one last. */
  actions?: ReactNode
  tabs?: ReactNode
  className?: string
}) {
  return (
    <header className={`pg-head ${className}`}>
      <div className="pg-row">
        {back}
        <h1 className="pg-title" title={title}>
          {title}
        </h1>
        {lead}
        <div className="pg-end">
          {search}
          {actions}
        </div>
      </div>
      {tabs ? <div className="pg-row pg-views">{tabs}</div> : null}
    </header>
  )
}

export type PageTab<T extends string> = {
  id: T
  label: string
  icon: LucideIcon
}

/** The page's views, over one record. */
export function PageTabs<T extends string>({
  label,
  tabs,
  active,
  onSelect,
}: {
  label: string
  tabs: readonly PageTab<T>[]
  active?: T
  onSelect: (id: T) => void
}) {
  return (
    <div className="pg-tabs" role="tablist" aria-label={label}>
      {tabs.map(({ id, label: name, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          className="pg-tab"
          aria-selected={active === id}
          title={name}
          onClick={() => onSelect(id)}
        >
          <Icon size={14} aria-hidden="true" />
          <span>{name}</span>
        </button>
      ))}
    </div>
  )
}

/** The page's search; Escape clears it. `hideClear` while the page itself offers Clear search. */
export function PageSearch({
  label,
  placeholder = label,
  value,
  onChange,
  field,
  hideClear = false,
}: {
  label: string
  placeholder?: string
  value: string
  onChange: (value: string) => void
  field?: Ref<HTMLInputElement>
  hideClear?: boolean
}) {
  return (
    <label className="pg-find">
      <SearchIcon size={14} aria-hidden="true" />
      <input
        ref={field}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || value === "") return
          event.preventDefault()
          event.stopPropagation()
          onChange("")
        }}
      />
      {value && !hideClear ? (
        <button
          type="button"
          aria-label="Clear search"
          title="Clear search"
          onClick={() => onChange("")}
        >
          <XIcon size={13} aria-hidden="true" />
        </button>
      ) : null}
    </label>
  )
}

/** No project chosen; a picker option needs a value that is not empty. */
const ALL = "__all"

/** Which project the page shows, beside its title: each with the sidebar's tile and name. */
export function PageScope({
  projects,
  value,
  onChange,
}: {
  projects: readonly { id: string; name: string; hint?: string }[]
  value: string
  onChange: (project: string) => void
}) {
  const looks = useProjectLooks()
  const everything = <LayoutGridIcon aria-hidden="true" />
  const tile = (project: { id: string; name: string }) => {
    const { letters, color } = projectFacts(project, looks)
    return <ProjectTile letters={letters} color={color} size="row" />
  }
  const known = projects.some(({ id }) => id === value)
  const listed = value && !known ? [{ id: value, name: value }, ...projects] : projects
  const chosen = listed.find(({ id }) => id === value)
  return (
    <div className="pg-scope">
      <FieldSelect
        label="Project"
        title={chosen?.name}
        value={value || ALL}
        icon={chosen ? tile(chosen) : everything}
        options={[
          { value: ALL, label: "All projects", icon: everything },
          ...listed.map((project) => ({
            value: project.id,
            label: project.name,
            icon: tile(project),
            hint: "hint" in project ? project.hint : undefined,
          })),
        ]}
        onChange={(next) => onChange(next === ALL ? "" : next)}
      />
    </div>
  )
}

/** A search or view that leaves nothing: one line with its mark, and the way back out. */
export function PageNoMatch({
  icon: Icon = SearchXIcon,
  title,
  children,
  testId,
}: {
  icon?: LucideIcon
  title: string
  children?: ReactNode
  testId?: string
}) {
  return (
    <div className="pg-none" data-testid={testId}>
      <Icon size={16} aria-hidden="true" />
      <h2>{title}</h2>
      {children}
    </div>
  )
}

/** A page with nothing on it yet: a mark, what belongs here in one line, and the way to start. */
export function PageEmpty({
  icon: Icon,
  title,
  text,
  children,
  testId,
}: {
  icon: LucideIcon
  title: string
  text: string
  /** The actions, the filled one first. */
  children?: ReactNode
  testId?: string
}) {
  return (
    <div className="pg-empty" data-testid={testId}>
      <span className="pg-empty-mark" aria-hidden="true">
        <Icon size={22} />
      </span>
      <h2>{title}</h2>
      <p>{text}</p>
      {children ? <div className="pg-empty-actions">{children}</div> : null}
    </div>
  )
}
