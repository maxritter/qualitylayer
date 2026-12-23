// The frame every factory stage shares: Standard's own page width, heading and meta line, the stage's
// rounds when it ran more than once, then the person's decision (when the stage waits for one) and
// what the stage recorded.

import type { LucideIcon } from "lucide-react"
import { CheckIcon, CircleDashedIcon, XIcon } from "lucide-react"
import type { ReactElement, ReactNode } from "react"
import type {
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../../factory-contracts.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { iconByName, surfaceIcon } from "../../factory/factory-icons.ts"
import { Bands } from "../../step-page/bands/Bands.tsx"
import { StageMemoryPill } from "./StageMemoryPill.tsx"
import { statusWords } from "./stage-words.ts"
import "./factory-stages.css"

/** What every stage page receives from the router. */
export type StagePageProps = {
  task: TaskDetail
  run: ResolvedFactoryRun
  stage: FactoryStageDef
  attempt: StageAttemptRecord | undefined
  attempts: readonly StageAttemptRecord[]
  /** No agent works on the task, so nothing on the page is under way. */
  idle?: boolean
  onSelectAttempt?: (attemptId: string) => void
  api?: Api
  onOpenMemory?: () => void
  /** The person's decision this stage waits on, above its records. */
  gate?: ReactNode
}

export const stageIcon = (stage: Pick<FactoryStageDef, "icon" | "surface">): LucideIcon =>
  iconByName(stage.icon, surfaceIcon(stage.surface))

const ROUND_ICON: Partial<Record<StageAttemptRecord["status"], LucideIcon>> = {
  passed: CheckIcon,
  incomplete: CheckIcon,
  failed: XIcon,
  cancelled: XIcon,
}

function Rounds({
  attempts,
  shown,
  idle,
  onSelect,
}: {
  attempts: readonly StageAttemptRecord[]
  shown: string | undefined
  idle: boolean
  onSelect: (attemptId: string) => void
}) {
  return (
    <fieldset className="fs-rounds" aria-label="Rounds">
      {attempts.map((item) => {
        const Icon = ROUND_ICON[item.status] ?? CircleDashedIcon
        return (
          <button
            key={item.attemptId}
            type="button"
            className="fs-round-btn"
            aria-pressed={item.attemptId === shown}
            title={`Round ${item.visit}: ${statusWords(item, idle)}`}
            onClick={() => onSelect(item.attemptId)}
          >
            <Icon size={13} aria-hidden="true" />
            Round {item.visit}
          </button>
        )
      })}
    </fieldset>
  )
}

export function StageShell({
  task,
  stage,
  attempt,
  attempts,
  idle = false,
  onSelectAttempt,
  api,
  onOpenMemory,
  gate,
  meta,
  testId,
  children,
}: StagePageProps & { meta: string; testId: string; children?: ReactNode }): ReactElement {
  const Icon = stageIcon(stage)
  return (
    <div className="sp-page" data-testid={testId} data-stage={stage.id}>
      <Bands
        gist={{
          title: (
            <>
              <Icon className="bd-title-icon" aria-hidden="true" />
              {stage.displayName}
            </>
          ),
          meta,
          actions: (
            <>
              {attempts.length > 1 && onSelectAttempt ? (
                <Rounds
                  attempts={attempts}
                  shown={attempt?.attemptId}
                  idle={idle}
                  onSelect={onSelectAttempt}
                />
              ) : null}
              <StageMemoryPill
                task={task}
                stageId={stage.id}
                api={api}
                onOpenMemory={onOpenMemory}
              />
            </>
          ),
        }}
        core={
          <>
            {gate}
            {children}
          </>
        }
      />
    </div>
  )
}
