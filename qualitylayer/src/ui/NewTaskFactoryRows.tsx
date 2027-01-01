// New task's Factory row, and the one a pull request's review gets: the picker, the chosen factory's
// path and what it lets a person set for this one task.

import { ChevronRightIcon, FactoryIcon, ScanEyeIcon } from "lucide-react"
import { useId, useState } from "react"
import { FactoryParamsControls } from "./factory/FactoryParamsControls.tsx"
import { FactoryPath } from "./factory/FactoryPath.tsx"
import { routeHash } from "./hooks-route-hash.ts"
import { leaving } from "./kit/leaving.ts"
import { ModelPick, type PickOption } from "./ModelPick.tsx"
import { LaunchRow } from "./NewTaskParts.tsx"
import type { NewTaskProps, useNewTaskModel } from "./new-task-model.ts"

export type NewTaskModel = ReturnType<typeof useNewTaskModel>
export type RowProps = { props: NewTaskProps; m: NewTaskModel }

/** The picker's entry for the project's own default; a start with it names no factory. */
const FOLLOW = "project-default"

const entryOption =
  (m: NewTaskModel) =>
  (entry: NewTaskModel["factoryState"]["entries"][number]): PickOption => ({
    id: entry.id,
    name: m.factoryState.name(entry.id),
    icon: <FactoryIcon size={14} />,
    disabled: !entry.valid,
    ...(entry.builtIn ? {} : { note: entry.personal ? "This computer" : "Repository" }),
    title: entry.description,
  })

/** The chosen factory while the repository's own list does not hold it (or none is chosen yet). */
const keptOption = (m: NewTaskModel): PickOption[] =>
  m.factoryId && !m.factoryState.entries.some((entry) => entry.id === m.factoryId)
    ? [{ id: m.factoryId, name: m.factoryState.name(m.factoryId), icon: <FactoryIcon size={14} /> }]
    : []

const chooseFactory = (m: NewTaskModel) => (id: string) => {
  m.setFactoryId(id === FOLLOW ? "" : id)
  m.setFactoryParams({})
}

function factoryOptions(m: NewTaskModel): PickOption[] {
  const f = m.factoryState
  const icon = <FactoryIcon size={14} />
  if (m.automatic) {
    const picks = { id: FOLLOW, name: "Automatic: your agent picks the one that fits", icon }
    return [picks, ...f.entries.map(entryOption(m))]
  }
  const follow = f.catalog
    ? { id: FOLLOW, name: f.defaultName, note: "Project default", icon }
    : { id: FOLLOW, name: "Project default", icon }
  // The default stands once, as the first entry; an earlier explicit pick of it keeps its own.
  const others = f.entries
    .filter((entry) => entry.id !== f.defaultId || entry.id === m.factoryId)
    .map(entryOption(m))
  const kept = keptOption(m)
  return [follow, ...others, ...kept]
}

/** What the factory lets a person set for this one task: closed, with how many differ in view. */
function TaskOverrides({ m }: { m: NewTaskModel }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const parameters = Object.fromEntries(
    Object.entries(m.selectedFactorySpec?.parameters ?? {}).filter(([, def]) => !def.supersededBy),
  )
  const own = Object.entries(parameters).filter(([, def]) => def.scope === "task")
  if (own.length === 0) return null
  const changed = own.filter(
    ([key, def]) => (m.factoryParams[key] ?? def.default) !== def.default,
  ).length
  return (
    <>
      <button
        type="button"
        className="q-nt-fold"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        Task overrides
        <span>{changed ? `${changed} changed` : "None"}</span>
        <ChevronRightIcon size={13} aria-hidden="true" />
      </button>
      {open ? (
        <div id={id} className="q-nt-overrides">
          <FactoryParamsControls
            parameters={parameters}
            values={m.factoryParams}
            onChange={m.setFactoryParam}
            scope="task"
            disabled={m.starting}
          />
        </div>
      ) : null}
    </>
  )
}

/** The chosen factory's path, what a preview has not shown yet, and its overrides. */
function FactoryLine({ m }: { m: NewTaskModel }) {
  const f = m.factoryState
  const spec = m.selectedFactorySpec
  const preview = f.entries.find((entry) => entry.id === f.id)?.preview
  if (spec)
    return (
      <div className="q-nt-factory-line">
        <FactoryPath spec={spec} params={m.factoryParams} />
        <TaskOverrides m={m} />
        {preview ? <p>{preview}</p> : null}
      </div>
    )
  return f.detail === null || f.catalog === null ? (
    <p className="q-nt-hint" role="status">
      Factory details unavailable
    </p>
  ) : null
}

/** For a pull request: QualityLayer's own review, or a factory made for reviews when there is one. */
export function ReviewFactoryRow({ m }: { m: NewTaskModel }) {
  const f = m.factoryState
  if (f.entries.length === 0 && !m.factoryId) return null
  return (
    <LaunchRow icon={FactoryIcon} label="Factory" testId="new-review-factory">
      <ModelPick
        label="Choose factory"
        look="row"
        value={m.factoryId || FOLLOW}
        options={[
          { id: FOLLOW, name: "Standard review", icon: <ScanEyeIcon size={14} /> },
          ...keptOption(m),
          ...f.entries.map(entryOption(m)),
        ]}
        disabled={m.starting}
        onChange={chooseFactory(m)}
      />
      {m.factoryId ? <FactoryLine m={m} /> : null}
    </LaunchRow>
  )
}

export function FactoryRow({ props, m }: RowProps) {
  const f = m.factoryState
  return (
    <LaunchRow icon={FactoryIcon} label="Factory" testId="new-task-factory-section">
      <div className="q-nt-pair">
        <ModelPick
          label="Choose factory"
          look="row"
          value={m.factoryId || FOLLOW}
          options={factoryOptions(m)}
          disabled={m.starting || !f.catalog}
          onChange={chooseFactory(m)}
        />
        <a
          className="q-btn"
          href={routeHash({ view: "factories", project: m.target?.project.id, factoryId: f.id })}
          onClick={leaving(props.onClose)}
        >
          Browse factories
        </a>
      </div>
      {m.automatic ? (
        <p className="q-nt-hint">You see its choice and the reason before the plan starts</p>
      ) : (
        <FactoryLine m={m} />
      )}
    </LaunchRow>
  )
}
