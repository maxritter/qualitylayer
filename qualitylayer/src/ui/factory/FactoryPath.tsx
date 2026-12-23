// The way a task takes through a factory: its stages in order, with the mark of the person on each one
// that stops for them, and how often that is.

import { ChevronRightIcon } from "lucide-react"
import type { FactorySpec } from "../../factory-contracts.ts"
import { WhoMark } from "../kit/WhoMark.tsx"
import { factoryPath } from "../new-task-factory.ts"
import { iconByName, surfaceIcon } from "./factory-icons.ts"
import "./factory-path.css"

/** As many stages as fit one line with their names. */
const NAMED_STAGES = 4

function stopWords(times: number): string {
  if (times === 0) return "Never stops for you"
  if (times === 1) return "Stops for you once"
  return `Stops for you ${times} times`
}

export function FactoryPath({
  spec,
  params,
}: {
  spec: FactorySpec
  params: Record<string, string | boolean | number>
}) {
  const path = factoryPath(spec, params)
  const times = path.reduce((sum, { stops }) => sum + stops, 0)
  // A long path names only the stages that stop for the person; the icons carry the others' names.
  const short = path.length > NAMED_STAGES
  return (
    <div className="q-fpath" data-testid="factory-path">
      <ol aria-label="Stages">
        {path.map(({ stage, stops }, at) => {
          const Icon = iconByName(stage.icon, surfaceIcon(stage.surface))
          return (
            <li
              key={stage.id}
              data-stops={stops > 0 || undefined}
              title={short ? stage.displayName : undefined}
            >
              <Icon size={13} aria-hidden="true" />
              <span className={short && stops === 0 ? "sr-only" : undefined}>
                {stage.displayName}
              </span>
              {stops > 0 ? <WhoMark who="you" label="Stops for you" /> : null}
              {at < path.length - 1 ? (
                <ChevronRightIcon className="next" size={12} aria-hidden="true" />
              ) : null}
            </li>
          )
        })}
      </ol>
      <p>
        {times > 0 ? <WhoMark who="you" /> : null}
        {stopWords(times)}
      </p>
    </div>
  )
}
