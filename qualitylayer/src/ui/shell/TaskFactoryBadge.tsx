// The header's factory chip: which factory the task runs on, and its pinned snapshot in a popover.

import { FactoryIcon } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { routeHash } from "../hooks-route-hash.ts"
import type { OwnerBarProps } from "./owner-bar-props.ts"

const CLASSIC = "Runs without a factory: made before version 16, or started as a chat."

/** What the chip says of a task's factory, as its run pinned it or, without a run, as the task holds it. */
function factoryFacts(task: OwnerBarProps["task"]) {
  const run = task.factoryRun
  const id = run?.factoryId ?? task.factoryId ?? task.factory?.id
  if (task.isClassic || !id) return { id, name: "Classic", classic: true, count: null, origin: "" }
  const standard = id === STANDARD_FACTORY_ID
  const builtIn = standard || task.source === "builtin" || run?.pinnedSpec.builtIn
  return {
    id,
    name: standard
      ? "Standard"
      : (run?.factoryName ?? task.displayName ?? task.factory?.name ?? id),
    classic: false,
    count: task.stageCount ?? run?.pinnedSpec.blueprint?.stageOrder.length ?? null,
    origin: builtIn ? "Built-in" : "Repository",
  }
}

export function TaskFactoryBadge({ task }: Pick<OwnerBarProps, "task">) {
  // A review on its own never had a factory: there is nothing to name.
  if (task.type === "review") return null
  const run = task.factoryRun
  const { id, name, classic, count, origin } = factoryFacts(task)
  const digest = run?.definitionDigest ?? task.pinDigest
  const overrides = Object.entries(run?.parameters ?? {}).filter(
    ([, v]) => v.origin !== "factory" && v.origin !== "default",
  )
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="ir-factory-chip"
            data-testid="task-factory-chip"
            title={classic ? CLASSIC : undefined}
          />
        }
      >
        <FactoryIcon size={13} />
        {name}
        {!classic && id !== STANDARD_FACTORY_ID && count ? ` · ${count} stages` : null}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="grid w-80 gap-2 p-4 text-[13px]"
        aria-label="Factory snapshot"
      >
        <strong>{name}</strong>
        <span>
          {classic ? CLASSIC : origin}
          {!classic && count ? ` · ${count} stages` : ""}
        </span>
        {overrides.length > 0 ? (
          <dl className="grid max-h-48 grid-cols-[1fr_auto] gap-1 overflow-auto">
            {overrides.map(([key, v]) => (
              <div key={key} className="contents">
                <dt>{run?.pinnedSpec.parameters?.[key]?.label ?? key}</dt>
                <dd className="font-mono">{String(v.value)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {digest ? (
          <span className="break-all text-xs text-muted-foreground">
            Pinned · <code>{digest}</code>
          </span>
        ) : null}
        <a
          className="q-link"
          href={routeHash({
            view: "factories",
            project: task.project,
            ...(id ? { factoryId: id } : {}),
          })}
        >
          {classic ? "Browse factories" : "Open factory"}
        </a>
      </PopoverContent>
    </Popover>
  )
}
