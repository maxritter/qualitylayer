// One stage: who works, what stops for the person, what is checked, what the page and the agent get.
// Always in this order.
import {
  BrainIcon,
  ChevronDownIcon,
  CircleOffIcon,
  EyeIcon,
  HandIcon,
  HistoryIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
} from "lucide-react"
import { Fragment, useState } from "react"
import { usualStage } from "../../../core/factory-runs/figures.ts"
import type {
  FactoryRunRow,
  FactoryStageDef,
  MemoryStagePolicy,
} from "../../../factory-contracts.ts"
import { formatDuration, plural } from "../factory-format.ts"
import { describeMemoryPolicy } from "../factory-helpers.ts"
import { Who } from "./PanelAgents.tsx"
import { Lists, OwnPage, PromptRow } from "./PanelBlocks.tsx"
import { Choice, type Option } from "./PanelControls.tsx"
import { PageRow } from "./PanelPage.tsx"
import { Differs, Refused, Row, Words } from "./PanelParts.tsx"
import { Setting } from "./PanelSetting.tsx"
import { PanelWays } from "./PanelWays.tsx"
import type { PanelModel } from "./panel-model.ts"
import { asksPerson, goesOn, stageRows, startsFresh } from "./panel-rows.ts"
import { memoryLines } from "./panel-words.ts"

type Props = { model: PanelModel; stage: FactoryStageDef }

function Session({ model, stage }: Props) {
  const { session } = stageRows(model.spec, stage.id)
  if (session) return <Setting row={session} model={model} />
  return startsFresh(stage) ? (
    <Row icon={<RefreshCwIcon size={15} aria-hidden="true" />} name="Session" yaml="session">
      <Words>Fresh</Words>
    </Row>
  ) : null
}

function Stops({ model, stage }: Props) {
  const { approval } = stageRows(model.spec, stage.id)
  if (approval) return <Setting row={approval} model={model} />
  return (
    <Row
      icon={<HandIcon size={15} aria-hidden="true" />}
      name="Your approval"
      yaml={asksPerson(stage) ? "gates" : undefined}
    >
      <Words>{asksPerson(stage) ? "Always" : goesOn(model.spec, stage)}</Words>
    </Row>
  )
}

const POLICIES = [
  ["auto", "Auto", SparklesIcon, "Reads the project's lessons and saves what it decided"],
  ["read-only", "Read-only", EyeIcon, "Reads the project's lessons and changes none"],
  ["off", "Off", CircleOffIcon, "Reads and saves no lessons"],
] as const
const MEMORY = POLICIES.map(([id, label, Icon, says]) => ({
  id,
  label,
  icon: <Icon aria-hidden="true" />,
  says,
}))

const OWN_RULE = "Its own rule"
const memoryWords = (policy: MemoryStagePolicy): string =>
  MEMORY.find(({ id }) => id === policy)?.label ?? OWN_RULE

/** The choices; a rule written in the YAML stands first and says what it does. */
function memoryOptions(policy: MemoryStagePolicy): Option[] {
  const { mode, summary } = describeMemoryPolicy(policy)
  if (mode !== "custom") return MEMORY
  const icon = <SlidersHorizontalIcon aria-hidden="true" />
  return [{ id: mode, label: OWN_RULE, icon, says: summary.replace(/\.$/, "") }, ...MEMORY]
}

function MemoryUnder({ model, stage }: Props) {
  const { own, values } = model
  const { refused, retry, writes } = values
  const row = `memory:${stage.id}`
  const failed = refused.find((each) => each.row === row)
  if (failed) return <Refused words={failed.message} onRetry={() => retry(row)} />
  const before = own?.memoryBefore(stage.id)
  if (before === undefined) return null
  return (
    <Differs
      name="Memory"
      words={`Saved: ${memoryWords(before)}`}
      onReset={writes ? () => own?.setMemory(stage.id, before) : undefined}
    />
  )
}

/** What a rule of its own says, one line each. */
const RuleLines = ({ policy }: { policy: MemoryStagePolicy }) => (
  <dl className="fac-pan-lines">
    {memoryLines(policy).map(([what, says]) => (
      <Fragment key={what}>
        <dt>{what}</dt>
        <dd>{says}</dd>
      </Fragment>
    ))}
  </dl>
)

function Memory({ model, stage }: Props) {
  const [open, setOpen] = useState(false)
  const { own, values } = model
  const { mode, summary } = describeMemoryPolicy(stage.memory)
  const rule = mode === "custom"
  return (
    <Row
      icon={<BrainIcon size={15} aria-hidden="true" />}
      name="Memory"
      yaml="memory"
      hint={summary}
      extra={
        rule ? (
          <button
            type="button"
            className="fac-pan-count"
            aria-expanded={open}
            aria-label="What the rule says"
            title="What the rule says"
            onClick={() => setOpen(!open)}
          >
            <ChevronDownIcon size={12} aria-hidden="true" />
          </button>
        ) : null
      }
      under={
        <>
          {rule && open ? <RuleLines policy={stage.memory} /> : null}
          <MemoryUnder model={model} stage={stage} />
        </>
      }
    >
      {own && values.writes ? (
        <Choice
          label="Memory"
          value={mode}
          options={memoryOptions(stage.memory)}
          onChange={(next) => own.setMemory(stage.id, next as MemoryStagePolicy)}
        />
      ) : (
        <Words title={summary}>{memoryWords(stage.memory)}</Words>
      )}
    </Row>
  )
}

export const RunsRow = ({ words, onOpen }: { words: string; onOpen: () => void }) => (
  <button type="button" className="fac-pan-link" title="Open the runs" onClick={onOpen}>
    <span className="fac-pan-name">
      <HistoryIcon size={15} aria-hidden="true" />
      <span>Runs</span>
    </span>
    <span className="fac-pan-words">{words}</span>
  </button>
)

/** How often a stage ran, and how long it usually takes. */
function stageRunWords(runs: readonly FactoryRunRow[], stageId: string): string {
  const ran = runs.filter(({ attempts }) => attempts.some((each) => each.stageId === stageId))
  const usual = usualStage(runs, stageId)
  const words = ran.length === 0 ? "None yet" : plural(ran.length, "run")
  return usual ? `${words} · usually ${formatDuration(usual.ms)}` : words
}

export function PanelStage({ model, stage, onSaved }: Props & { onSaved: () => void }) {
  const { checks } = stageRows(model.spec, stage.id)
  const shown = { model, stage }
  return (
    <>
      <PanelWays model={model} ways={stage.to} />
      <Who {...shown} onSaved={onSaved} />
      <section className="fac-pan-group" aria-label="Session and approval">
        <Session {...shown} />
        <Stops {...shown} />
      </section>
      <section className="fac-pan-group" aria-label="What is checked">
        {checks.map((row) => (
          <Setting key={row.id} row={row} model={model} />
        ))}
        <Lists {...shown} />
      </section>
      <section className="fac-pan-group" aria-label="Page and instructions">
        <OwnPage {...shown} />
        <PageRow {...shown} />
        <PromptRow {...shown} />
        <Memory {...shown} />
        <RunsRow
          words={stageRunWords(model.runs, stage.id)}
          onOpen={() => model.onRuns(stage.id)}
        />
      </section>
    </>
  )
}
