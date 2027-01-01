// Automations tab: every schedule and event of a factory in words with its next time and who may start it,
// its local switch (never on after a pull), a try without changes that marks the stage on Blueprint, and
// one round now.
import { BotIcon, CalendarClockIcon } from "lucide-react"
import { type ComponentProps, type ReactElement, useState } from "react"
import type { AutomationState } from "../../core/factory-runtime/round-terms.ts"
import { ownValue } from "../../core/own-value.ts"
import type { FactoryAutomationDef, FactorySpec, RunNowResult } from "../../factory-contracts.ts"
import { Button } from "../components/ui/button.tsx"
import {
  DryRunResult,
  FactoryAutomationCard,
  RunNowAnswer,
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
  onRunNow: (automationId: string, definitionDigest: string) => Promise<RunNowResult>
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
            Your agent can add a schedule or an event.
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
  onRunNow,
  onHighlightStage,
  onOpenDefinitionFile,
  onOpenRefine,
}: FactoryAutomationsTabProps): ReactElement {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** What each one's last press came to. */
  const [answers, setAnswers] = useState<
    Record<string, { dry?: TestTriggerResult; now?: RunNowResult }>
  >({})

  const runtimeById = new Map(automations.map((item) => [item.automationId, item]))
  const isFree = ({ id }: FactoryAutomationDef) => Number(!runtimeById.get(id)?.waitsFor)
  // One whose schedule waits stands first; the others keep the order of the files.
  const defs = Object.values(spec.automations).sort((a, b) => isFree(a) - isFree(b))

  /** One press at a time; what went wrong is said above the cards. */
  async function pressing(id: string, failed: string, action: () => Promise<void>) {
    setBusyId(id)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(errorWords(err, failed))
    } finally {
      setBusyId(null)
    }
  }

  const handleToggle = ({ id }: FactoryAutomationDef, enabled: boolean) =>
    pressing(id, "Could not update automation state.", () =>
      onToggleEnabled(id, enabled, definitionDigest),
    )

  const handleTest = ({ id }: FactoryAutomationDef) =>
    pressing(id, "Dry-run test failed.", async () => {
      const result = await onTestTrigger(id)
      setAnswers((prev) => ({ ...prev, [id]: { dry: result } }))
      if (result.targetStage) onHighlightStage(result.targetStage)
    })

  const handleRunNow = ({ id }: FactoryAutomationDef) =>
    pressing(id, "It could not start.", async () => {
      const now = await onRunNow(id, definitionDigest)
      setAnswers((prev) => ({ ...prev, [id]: { now } }))
    })

  return (
    <div className="fac-scroll-pane" data-testid="factory-automations-tab">
      <div className="fac-pane">
        <div className="fac-pane-head">
          <h2 className="sr-only">Automations</h2>
          <p className="fac-pane-lead">
            A schedule or event starts something only on the computers where you turn it on, never
            by itself after a pull.
          </p>
        </div>

        {error ? <div className="fac-error">{error}</div> : null}

        {defs.length === 0 ? <NoAutomations spec={spec} onOpenRefine={onOpenRefine} /> : null}
        {defs.map((def) => {
          const answer = ownValue(answers, def.id)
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
                onRunNow={() => void handleRunNow(def)}
                onOpenFile={() => onOpenDefinitionFile(def.automationFile)}
              />
              {answer?.dry ? (
                <DryRunResult automationId={def.id} result={answer.dry} spec={spec} />
              ) : null}
              {answer?.now ? <RunNowAnswer automationId={def.id} result={answer.now} /> : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
