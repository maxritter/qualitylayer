// Automations tab: inbound schedules & events, UTC cron + next local occurrence,
// local enable toggle (never silently enabled on pull), sleep/awake status, untrusted-input shield,
// and dry-run 0-token `Test trigger` highlighting the matched stage on Blueprint.
import { BotIcon, CalendarClockIcon } from "lucide-react"
import { type ComponentProps, type ReactElement, useState } from "react"
import type { AutomationState } from "../../core/factory-runtime/round-terms.ts"
import { ownValue } from "../../core/own-value.ts"
import type { FactoryAutomationDef, FactorySpec } from "../../factory-contracts.ts"
import { Button } from "../components/ui/button.tsx"
import {
  DryRunResult,
  FactoryAutomationCard,
  type TestTriggerResult,
} from "./FactoryAutomationCard.tsx"
import { errorWords } from "./factory-format.ts"

export type { TestTriggerResult } from "./FactoryAutomationCard.tsx"

export type FactoryAutomationsTabProps = {
  spec: FactorySpec
  definitionDigest: string
  automations: readonly AutomationState[]
  /** Turning an automation on belongs to one repository; without one it can only be dry-run. */
  repository: ComponentProps<typeof FactoryAutomationCard>["repository"]
  onToggleEnabled: (
    automationId: string,
    enabled: boolean,
    definitionDigest: string,
  ) => Promise<void>
  onTestTrigger: (automationId: string) => Promise<TestTriggerResult>
  onHighlightStage: (stageId: string | null) => void
  onOpenDefinitionFile: (relPath: string) => void
  onOpenRefine: (seed: string) => void
}

/** A factory without automations starts only when the person starts it, a background one by an agent. */
function NoAutomations({
  spec,
  onOpenRefine,
}: Pick<FactoryAutomationsTabProps, "spec" | "onOpenRefine">) {
  return (
    <div className="fac-card">
      <div className="fac-card-row">
        <div style={{ display: "grid", gap: 4 }}>
          <span className="fac-cell-inline" style={{ fontWeight: 600, fontSize: 13.5 }}>
            <CalendarClockIcon size={15} aria-hidden="true" />
            <span>Nothing starts it by itself</span>
          </span>
          <span className="fac-note">
            {spec.background
              ? "Your agent starts this factory when you ask for it by name."
              : "You start this factory from New task, the Board or a terminal."}{" "}
            Your agent can add a schedule.
          </span>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => onOpenRefine("Add an inbound schedule automation")}
        >
          <BotIcon size={13} aria-hidden="true" />
          <span>Add with agent</span>
        </Button>
      </div>
    </div>
  )
}

export function FactoryAutomationsTab({
  spec,
  definitionDigest,
  automations,
  repository,
  onToggleEnabled,
  onTestTrigger,
  onHighlightStage,
  onOpenDefinitionFile,
  onOpenRefine,
}: FactoryAutomationsTabProps): ReactElement {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dryResults, setDryResults] = useState<Record<string, TestTriggerResult>>({})

  const defs = Object.values(spec.automations)
  const runtimeById = new Map(automations.map((item) => [item.automationId, item]))

  async function handleToggle(def: FactoryAutomationDef, enabled: boolean) {
    setBusyId(def.id)
    setError(null)
    try {
      await onToggleEnabled(def.id, enabled, definitionDigest)
    } catch (err) {
      setError(errorWords(err, "Could not update automation state."))
    } finally {
      setBusyId(null)
    }
  }

  async function handleTest(def: FactoryAutomationDef) {
    setBusyId(def.id)
    setError(null)
    try {
      const result = await onTestTrigger(def.id)
      setDryResults((prev) => ({ ...prev, [def.id]: result }))
      if (result.targetStage) {
        onHighlightStage(result.targetStage)
      }
    } catch (err) {
      setError(errorWords(err, "Dry-run test failed."))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="fac-scroll-pane" data-testid="factory-automations-tab">
      <div className="fac-pane">
        <div className="fac-pane-head">
          <h2 className="sr-only">Automations</h2>
          <p className="fac-pane-lead">
            A schedule runs only on the computers where you turn it on, never by itself after a
            pull.
          </p>
        </div>

        {error ? <div className="fac-error">{error}</div> : null}

        {defs.length === 0 ? <NoAutomations spec={spec} onOpenRefine={onOpenRefine} /> : null}
        {defs.map((def) => {
          const dry = ownValue(dryResults, def.id)
          return (
            <div key={def.id} style={{ display: "grid", gap: 10 }}>
              <FactoryAutomationCard
                def={def}
                runtime={runtimeById.get(def.id)}
                spec={spec}
                busy={busyId === def.id}
                repository={repository}
                onToggle={(next) => void handleToggle(def, next)}
                onTest={() => void handleTest(def)}
                onOpenFile={() => onOpenDefinitionFile(def.automationFile)}
              />
              {dry ? <DryRunResult automationId={def.id} result={dry} spec={spec} /> : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
