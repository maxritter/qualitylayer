// A setting that is a parameter of the factory: approvals, the session, reviews, scans and its own ones.
import {
  BotIcon,
  ChartLineIcon,
  ChevronDownIcon,
  EyeIcon,
  GitPullRequestIcon,
  HandIcon,
  KeyRoundIcon,
  type LucideIcon,
  PackageIcon,
  RefreshCwIcon,
  ScaleIcon,
  ScanEyeIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  UserCheckIcon,
  WorkflowIcon,
} from "lucide-react"
import { useState } from "react"
import { ownValue } from "../../../core/own-value.ts"
import { type ConfigRow, paramLabel } from "../standard-config.ts"
import { skippedTogether } from "./approvals.ts"
import { ParamControl } from "./PanelControls.tsx"
import { Differs, Note, Refused, Row, Words } from "./PanelParts.tsx"
import type { PanelModel } from "./panel-model.ts"
import { rowHint, rowName, valueWords } from "./panel-words.ts"

const ICONS: Readonly<Record<string, LucideIcon>> = {
  runs: BotIcon,
  planApproval: HandIcon,
  finalApproval: HandIcon,
  sessionMode: RefreshCwIcon,
  designReview: ScanEyeIcon,
  independentReview: ScaleIcon,
  secondOpinion: UserCheckIcon,
  securityScans: ShieldCheckIcon,
  sonar: ChartLineIcon,
  pullRequest: GitPullRequestIcon,
  pullRequestWatch: EyeIcon,
  scanSecrets: KeyRoundIcon,
  scanDependencies: PackageIcon,
  scanWorkflows: WorkflowIcon,
  scanRiskyCode: ShieldAlertIcon,
}
const iconOf = (id: string) => ownValue(ICONS, id) ?? SlidersHorizontalIcon

type Props = { row: ConfigRow; model: PanelModel }

function Kinds({ row, model: { values } }: Props) {
  return (
    <fieldset className="fac-pan-kinds" aria-label={`${rowName(row.def)}: kinds`}>
      {row.children.map((kind) => {
        const Icon = iconOf(kind.id)
        const on = values.values[kind.id] === true
        return (
          <button
            key={kind.id}
            type="button"
            aria-pressed={on}
            title={kind.description}
            disabled={!values.writes}
            onClick={() => values.choose(kind.id, !on)}
          >
            <Icon size={12} aria-hidden="true" />
            <span>{paramLabel(kind)}</span>
          </button>
        )
      })}
    </fieldset>
  )
}

function KindsCount({ row, model, open, onOpen }: Props & { open: boolean; onOpen: () => void }) {
  const { values } = model.values
  if (row.children.length === 0 || values[row.def.id] === "off") return null
  const on = row.children.filter(({ id }) => values[id] === true).length
  const words = `${on} of ${row.children.length} kinds run. Choose which.`
  return (
    <button
      type="button"
      className="fac-pan-count"
      aria-expanded={open}
      aria-label={`${rowName(row.def)}: ${words}`}
      title={words}
      onClick={onOpen}
    >
      {on}/{row.children.length}
      <ChevronDownIcon size={12} aria-hidden="true" />
    </button>
  )
}

const BEFORE = { standard: "Built-in", builtin: "Built-in", own: "Saved" } as const
/** What the row's value is compared with. */
export const beforeWord = ({ kind, scope }: PanelModel): string =>
  scope?.chosen ? "Yours" : BEFORE[kind]

const SKIPPED: Readonly<Record<string, string>> = {
  planApproval: "Built without asking you.",
  finalApproval: "The Plan's approval is skipped too.",
}

/** What a skipped approval means; the Plan's says when it is skipped because of the final one. */
function skippedWords(id: string, model: PanelModel): string | undefined {
  const { values } = model.values
  if (values[id] !== "skip") return undefined
  const together = skippedTogether(values)
  // A factory without a Plan approval, or one that still asks for it, skips only this one.
  if (id === "finalApproval" && !together) return undefined
  return id === "planApproval" && together
    ? "Skipped with the final approval; Ask me brings back both."
    : ownValue(SKIPPED, id)
}

/** What the row's own value is compared with; a repository can keep one that is the same as yours. */
function wasWords(def: ConfigRow["def"], own: readonly string[], model: PanelModel): string {
  const { base, values } = model.values
  if (own.every((id) => values[id] === base[id])) return "Set for this repository, same as yours."
  const was = own.includes(def.id) ? valueWords(def, base[def.id]) : "other kinds"
  return `${beforeWord(model)}: ${was}`
}

function Under({ row, model }: Props) {
  const { changed, writes, refused, retry, reset } = model.values
  const { def } = row
  const keys = [def.id, ...row.children.map(({ id }) => id)]
  const failed = refused.find((each) => keys.includes(each.row))
  if (failed) return <Refused words={failed.message} onRetry={() => retry(failed.row)} />
  const skipped = skippedWords(def.id, model)
  const own = keys.filter((id) => changed.has(id))
  if (own.length === 0) return skipped ? <Note>{skipped}</Note> : null
  return (
    <Differs
      name={rowName(def)}
      words={[skipped, wasWords(def, own, model)].filter(Boolean).join(" ")}
      onReset={writes ? () => reset(def.id, own) : undefined}
    />
  )
}

export function Setting({ row, model }: Props) {
  const [open, setOpen] = useState(false)
  const { def } = row
  const { values, writes, choose } = model.values
  const Icon = iconOf(def.id)
  const value = values[def.id]
  return (
    <Row
      id={def.id}
      icon={<Icon size={15} aria-hidden="true" />}
      name={rowName(def)}
      hint={rowHint(def)}
      extra={<KindsCount row={row} model={model} open={open} onOpen={() => setOpen(!open)} />}
      under={
        <>
          {open && value !== "off" ? <Kinds row={row} model={model} /> : null}
          <Under row={row} model={model} />
        </>
      }
    >
      {writes && !def.locked ? (
        <ParamControl def={def} value={value} onChange={(next) => choose(def.id, next)} />
      ) : (
        <Words>{valueWords(def, value)}</Words>
      )}
    </Row>
  )
}
