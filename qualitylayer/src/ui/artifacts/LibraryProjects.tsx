// The Artifacts list's projects in the person's order: each one drags, moves with ⌥↑/⌥↓ and has its
// menu, on the same saved order and hidden flags as the task list. Projects without artifacts fold
// under one line once there are many.

import type { LookPatch } from "../../core/project-look.ts"
import type { Api } from "../api.ts"
import type { Route } from "../hooks.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { useProjectMenu } from "../sidebar/ProjectMenu.tsx"
import { hideProject, toggleOf } from "../sidebar/project-list-keys.ts"
import { useProjectOrder } from "../sidebar/use-project-order.ts"
import type { LibraryProject } from "./LibraryActions.tsx"
import { LibraryGroupSection } from "./LibraryGroupSection.tsx"
import type { LibraryState } from "./library-state.ts"
import type { LibraryGroup, LibraryRow } from "./model.ts"

/** Projects without artifacts listed on their own; more fold under one line. */
const BARE_SHOWN = 3

export type LibraryFolds = {
  isFolded: (group: LibraryGroup) => boolean
  toggle: (group: LibraryGroup) => void
  shown: (group: LibraryGroup) => number
  showMore: (group: LibraryGroup) => void
}

export type LibraryProjectsProps = {
  groups: LibraryGroup[]
  /** Every project in the person's order, hidden ones too: a move keeps them where they stand. */
  order: string[]
  onOrder: ((ids: string[]) => void) | undefined
  onLook: ((projectId: string, patch: LookPatch) => void) | undefined
  folds: LibraryFolds
  query: string
  state: LibraryState
  set: (patch: Partial<LibraryState>) => void
  now: number
  api: Api
  choices: LibraryProject[]
  reload: () => void
  go: (route: Route) => void
  open: (row: LibraryRow, location: string) => void
  onNew: (projectId: string) => void
}

/** The projects of one run, which move among themselves. */
function ProjectRun(props: LibraryProjectsProps) {
  const { groups, onLook, folds, query, state, set, onNew } = props
  const movable = groups.filter((group) => !group.hidden)
  const shown = movable.map(({ facts }) => facts.id)
  const order = useProjectOrder<HTMLFieldSetElement>({
    full: props.order,
    shown,
    onOrder: props.onOrder,
  })
  const labelOf = (id: string) => groups.find(({ facts }) => facts.id === id)?.facts.label ?? ""
  const menu = useProjectMenu({
    // The task list's menu says where the project lives; here its name is enough.
    projects: groups.map(({ facts, hidden }) => ({
      ...facts,
      folder: "",
      hidden,
      first: shown[0] === facts.id,
      last: shown.at(-1) === facts.id,
    })),
    focusHeader: (id) => toggleOf(order.list.current, id)?.focus(),
    actions: {
      move: order.move,
      hide: (id) => {
        if (onLook !== undefined) hideProject(onLook, id, labelOf(id))
      },
      show: (id) => onLook?.(id, { hidden: false }),
    },
  })
  const toggleFold = (id: string) => {
    const group = groups.find(({ facts }) => facts.id === id)
    if (group !== undefined) folds.toggle(group)
  }
  const keyed = groups.map((group) => ({ id: group.facts.id, folded: folds.isFolded(group) }))
  return (
    <fieldset
      ref={order.list}
      aria-label="Projects"
      className="lib-run min-w-0"
      onKeyDown={order.keys(keyed, toggleFold)}
    >
      {groups.map((group) => (
        <LibraryGroupSection
          key={group.facts.id}
          group={group}
          folded={folds.isFolded(group)}
          limit={folds.shown(group)}
          query={query}
          state={state}
          set={set}
          now={props.now}
          api={props.api}
          choices={props.choices}
          reload={props.reload}
          go={props.go}
          open={props.open}
          onToggle={() => folds.toggle(group)}
          onShowMore={() => folds.showMore(group)}
          onNew={() => onNew(group.facts.id)}
          order={order}
          onMenu={onLook === undefined ? undefined : menu.open}
        />
      ))}
      {menu.node}
    </fieldset>
  )
}

export function LibraryProjects(props: LibraryProjectsProps) {
  const { groups } = props
  const bare = groups.filter((group) => group.total === 0)
  // Many projects without artifacts would push the ones that have some off the page.
  if (bare.length <= BARE_SHOWN) return <ProjectRun {...props} />
  return (
    <>
      <ProjectRun {...props} groups={groups.filter((group) => group.total > 0)} />
      <Disclosure
        className="lib-bare"
        head="Projects without artifacts"
        count={bare.length}
        countLabel={`${bare.length} projects`}
      >
        <ProjectRun {...props} groups={bare} />
      </Disclosure>
    </>
  )
}
