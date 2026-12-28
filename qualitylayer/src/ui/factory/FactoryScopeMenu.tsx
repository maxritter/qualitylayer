// The scope switcher: All repositories, Built-in and each registered repository.
// One menu shared by the directory, Standard's Config and Runs, so a scope reads the same everywhere.
import { CheckIcon, ChevronsUpDownIcon, type LucideIcon } from "lucide-react"
import type { ReactElement } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import { projectFacts } from "../sidebar/project-model.ts"

export type ScopeItem = {
  value: string
  label: string
  sub?: string
  icon?: LucideIcon
  /** A repository, by its ID and name: it shows its tile instead of an icon. */
  repository?: boolean
}

export type ScopeSection = { head?: string; items: readonly ScopeItem[] }

/** A repository's tile, with the letters and color it has in the sidebar. */
export function RepoTile({ id, name }: { id: string; name: string }) {
  const { letters, color } = projectFacts({ id, name }, useProjectLooks())
  return <ProjectTile letters={letters} color={color} />
}

/** A scope's mark: the repository's tile, else its icon. */
function ScopeMark({ item }: { item: ScopeItem | undefined }) {
  if (item?.repository) return <RepoTile id={item.value} name={item.label} />
  return item?.icon ? <item.icon size={14} aria-hidden="true" /> : null
}

/** What is chosen now, or only the arrows. */
function ScopeButton({
  label,
  current,
  compact,
  testId,
}: {
  label: string
  current: ScopeItem | undefined
  compact: boolean
  testId: string | undefined
}) {
  return (
    <DropdownMenuTrigger
      className={compact ? "q-btn sm quiet icon fac-switch" : "fac-scope-btn"}
      title={compact ? label : undefined}
      aria-label={current ? `${label}: ${current.label}` : label}
      data-testid={testId}
    >
      {compact ? null : (
        <>
          <ScopeMark item={current} />
          <span className="fac-scope-v">{current?.label ?? label}</span>
        </>
      )}
      <ChevronsUpDownIcon size={13} aria-hidden="true" />
    </DropdownMenuTrigger>
  )
}

export function FactoryScopeMenu({
  label,
  value,
  sections,
  onChange,
  testId,
  compact = false,
}: {
  label: string
  value: string
  sections: readonly ScopeSection[]
  onChange: (value: string) => void
  testId?: string
  /** Only the arrows, beside a title that already names the choice. */
  compact?: boolean
}): ReactElement {
  const all = sections.flatMap((s) => s.items)
  const current = all.find((item) => item.value === value) ?? (compact ? undefined : all[0])
  return (
    <DropdownMenu>
      <ScopeButton label={label} current={current} compact={compact} testId={testId} />
      <DropdownMenuContent className="fac-scope-menu" aria-label={label}>
        {sections.map((section, index) => (
          <DropdownMenuGroup key={section.head ?? `s${index}`}>
            {index > 0 ? <DropdownMenuSeparator /> : null}
            {section.head ? <div className="fac-scope-h">{section.head}</div> : null}
            {section.items.map((item) => {
              return (
                <DropdownMenuItem
                  key={item.value}
                  className="fac-scope-item"
                  data-checked={item.value === value ? "true" : undefined}
                  onClick={() => onChange(item.value)}
                >
                  <ScopeMark item={item} />
                  <span className="fac-scope-text">
                    <b>{item.label}</b>
                    {item.sub ? <small>{item.sub}</small> : null}
                  </span>
                  {item.value === value ? (
                    <CheckIcon size={14} aria-hidden="true" className="fac-scope-ck" />
                  ) : null}
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
