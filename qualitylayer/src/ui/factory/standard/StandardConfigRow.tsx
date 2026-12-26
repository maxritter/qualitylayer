// One choice of Standard: its control, the agent that does it here, and what became of the last click.
import {
  ChartLineIcon,
  CheckIcon,
  EyeIcon,
  GitPullRequestIcon,
  HandIcon,
  KeyRoundIcon,
  LoaderCircleIcon,
  type LucideIcon,
  PackageIcon,
  PlayIcon,
  ScaleIcon,
  ScanEyeIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  TriangleAlertIcon,
  UserCheckIcon,
  WorkflowIcon,
} from "lucide-react"
import { ownValue } from "../../../core/own-value.ts"
import type { FactoryTeammateReadiness } from "../../../factory-contracts.ts"
import { Button } from "../../components/ui/button.tsx"
import { Switch } from "../../components/ui/switch.tsx"
import { AgentMark } from "../../kit/marks/AgentMark.tsx"
import { Segmented } from "../../Segmented.tsx"
import { standInWords } from "../FactoryRoles.tsx"
import { humanAgentName } from "../factory-helpers.ts"
import { iconByName } from "../factory-icons.ts"
import { modelWords } from "../factory-words.ts"
import {
  type ConfigRow,
  orderedChoices,
  paramHint,
  paramLabel,
  patchFor,
} from "../standard-config.ts"
import type { RowError, StandardDefaults } from "./use-standard-defaults.ts"

const PARAM_ICONS: Readonly<Record<string, LucideIcon>> = {
  planApproval: HandIcon,
  designReview: ScanEyeIcon,
  sessionMode: PlayIcon,
  finalApproval: ShieldCheckIcon,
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

/** Which worker runs a review, to show the agent it binds to on this computer. */
const REVIEW_WORKERS: Readonly<Record<string, string>> = {
  independentReview: "reviewer",
  secondOpinion: "second-opinion",
}

type RowProps = { row: ConfigRow; defaults: StandardDefaults }

function RowControl({ row: { def }, defaults }: RowProps) {
  const { values, pending, canWrite, save, spec } = defaults
  const current = values[def.id]
  const label = paramLabel(def)
  const disabled = !canWrite || def.locked || pending[def.id] !== undefined
  if (def.type === "enum")
    return (
      <Segmented
        size="sm"
        label={label}
        value={String(current)}
        onChange={(next) => {
          if (next !== current) void save(def.id, patchFor(def.id, next, spec))
        }}
        options={orderedChoices(def).map((choice) => {
          const Icon = choice.icon ? iconByName(choice.icon) : SlidersHorizontalIcon
          return {
            id: choice.value,
            label: choice.label ?? choice.value,
            icon: <Icon aria-hidden="true" />,
            disabled,
            ...(choice.description ? { hint: choice.description } : {}),
          }
        })}
      />
    )
  if (def.type === "boolean")
    return (
      <Switch
        checked={Boolean(current)}
        disabled={disabled}
        aria-label={label}
        onCheckedChange={(next) => void save(def.id, { [def.id]: next })}
      />
    )
  return null
}

/** Toggles grouped under a control, while it is on. */
function RowKinds({ row, defaults }: RowProps) {
  const { values, pending, canWrite, save } = defaults
  if (row.children.length === 0 || values[row.def.id] === "off") return null
  return (
    <fieldset className="fac-cfg-chips" aria-label={`${paramLabel(row.def)} kinds`}>
      {row.children.map((child) => {
        const Icon = ownValue(PARAM_ICONS, child.id) ?? ShieldCheckIcon
        const on = Boolean(values[child.id])
        return (
          <button
            key={child.id}
            type="button"
            aria-pressed={on}
            disabled={!canWrite || pending[child.id] !== undefined}
            title={child.description}
            onClick={() => void save(row.def.id, { [child.id]: !on })}
          >
            <Icon size={12} aria-hidden="true" />
            <span>{paramLabel(child)}</span>
          </button>
        )
      })}
    </fieldset>
  )
}

/** The agent on this computer that does a review. */
function RowAgent({
  paramId,
  readiness,
}: {
  paramId: string
  readiness: FactoryTeammateReadiness | null | undefined
}) {
  const worker = ownValue(REVIEW_WORKERS, paramId)
  const binding = worker ? readiness?.bindings.find((b) => b.workerId === worker) : undefined
  if (!binding?.resolvedAgent) return null
  const model = modelWords(binding.resolvedAgent, binding.resolvedModel)
  return (
    <span className="fac-cfg-who">
      <AgentMark agent={binding.resolvedAgent} size={13} />
      <b>{humanAgentName(binding.resolvedAgent)}</b>
      <span>{[model, standInWords(binding)].filter(Boolean).join(" · ")}</span>
    </span>
  )
}

function RowStatus({ saving, saved }: { saving: boolean; saved: boolean }) {
  if (saving)
    return (
      <span className="fac-cfg-status" role="status">
        <LoaderCircleIcon size={12} aria-hidden="true" />
        Saving…
      </span>
    )
  return saved ? (
    <span className="fac-cfg-status" data-tone="ok" role="status">
      <CheckIcon size={12} aria-hidden="true" />
      Saved · new tasks use it
    </span>
  ) : null
}

function RowProblem({
  rowId,
  error,
  defaults,
}: {
  rowId: string
  error: RowError
  defaults: StandardDefaults
}) {
  return (
    <div className="fac-cfg-err" role="alert" data-testid={`standard-save-error-${rowId}`}>
      <TriangleAlertIcon size={13} aria-hidden="true" />
      <span>Not saved. {error.message}</span>
      <Button size="xs" variant="outline" onClick={() => void defaults.reloadRow(rowId)}>
        Reload defaults
      </Button>
      <Button size="xs" variant="ghost" onClick={() => void defaults.reapply(rowId)}>
        Reapply my choice
      </Button>
    </div>
  )
}

export function StandardConfigRow({
  row,
  defaults,
  readiness,
}: RowProps & { readiness: FactoryTeammateReadiness | null | undefined }) {
  const { def } = row
  const { values, pending, changed, rowErrors, savedAt, override } = defaults
  const keys = [def.id, ...row.children.map((child) => child.id)]
  const Icon = ownValue(PARAM_ICONS, def.id) ?? SlidersHorizontalIcon
  const error = rowErrors[def.id]
  const hint = paramHint(def, values[def.id])
  const inline = def.type === "boolean"
  const control = <RowControl row={row} defaults={defaults} />
  return (
    <div className="fac-cfg-row" data-param-id={def.id} data-error={error ? "true" : undefined}>
      <div className="fac-cfg-l">
        <Icon size={15} aria-hidden="true" />
        <span className="fac-cfg-name" title={def.description}>
          {paramLabel(def)}
        </span>
        {keys.some((key) => changed.has(key)) ? (
          <i
            className="fac-cfg-dot"
            title={override ? "Changed from your defaults" : "Changed from built-in"}
          />
        ) : null}
        {inline ? <span className="fac-cfg-end">{control}</span> : null}
      </div>
      {inline ? null : control}
      <RowKinds row={row} defaults={defaults} />
      {values[def.id] !== "off" ? <RowAgent paramId={def.id} readiness={readiness} /> : null}
      {hint ? <span className="fac-cfg-hint">{hint}</span> : null}
      <RowStatus
        saving={keys.some((key) => pending[key] !== undefined)}
        saved={savedAt === def.id}
      />
      {error ? <RowProblem rowId={def.id} error={error} defaults={defaults} /> : null}
    </div>
  )
}
